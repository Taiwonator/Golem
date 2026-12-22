import { createHash } from 'node:crypto';
import { S3Client, ListObjectsV2Command, GetObjectCommand, PutObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { z } from 'zod/v4';

const maxBytes = 10 * 1024 * 1024;
const maxPixels = 20_000_000;
const defaultDownloadHosts = ['*.oaiusercontent.com', 'files.openai.com'];
const splitList = (value = '') => value.split(',').map((part) => part.trim()).filter(Boolean);
const hash = (value) => createHash('sha256').update(value).digest('hex');
const keySchema = z.string().min(1).max(1024);
export const listImagesSchema = z.object({
  prefix: z.string().max(1024).default('').describe('Optional key prefix relative to the configured gallery/ folder, not a filename search.'),
  cursor: z.string().min(1).max(8192).optional(),
  limit: z.number().int().min(1).max(100).default(20),
}).strict();
export const getImageSchema = z.object({ key: keySchema }).strict();
export const uploadImageSchema = z.object({
  requestId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{7,63}$/)
    .describe('Generate once per upload. Reuse this ID and the same file on retries.'),
  file: z.object({
    download_url: z.string().url().max(16000),
    file_id: z.string().min(1).max(256),
    mime_type: z.string().max(200).optional(),
    file_name: z.string().max(1024).optional(),
  }).strict().describe('User-attached image supplied through ChatGPT file parameters. Never invent file URLs or encode image bytes in arguments.'),
}).strict();
export const imageSchema = z.object({
  key: z.string(), filename: z.string(), url: z.string().url(),
  contentType: z.string().nullable(), size: z.number(), lastModified: z.string().nullable(),
  verified: z.boolean(), width: z.number().optional(), height: z.number().optional(),
  reused: z.boolean().optional(),
  deployment: z.enum(['triggered', 'failed', 'not-configured', 'unchanged']).optional(),
});
export const listImagesOutputSchema = z.object({
  images: z.array(imageSchema), prefix: z.string(), scannedKeys: z.number(), nextCursor: z.string().nullable(),
});

export class S3ImageError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export function readS3Config(env = process.env) {
  return {
    bucket: env.S3_BUCKET, region: env.S3_REGION, prefix: env.GOLEM_S3_PREFIX || 'gallery/',
    buildHookUrl: env.GOLEM_NETLIFY_BUILD_HOOK_URL,
    accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY, sessionToken: env.S3_SESSION_TOKEN,
    allowedUserIds: splitList(env.GOLEM_S3_ALLOWED_USER_IDS),
    downloadHosts: [...defaultDownloadHosts, ...splitList(env.GOLEM_S3_FILE_DOWNLOAD_HOSTS)],
  };
}

function safePath(value) {
  return !value.startsWith('/') && !value.split('/').some((part) => part === '.' || part === '..')
    && !/[\x00-\x1f\x7f\\]/.test(value) && Buffer.byteLength(value) <= 1024;
}

export function conditionalPut(input) {
  const command = new PutObjectCommand({ ...input, IfNoneMatch: '*' });
  // The site's installed SDK predates PutObject.IfNoneMatch serialization. Add
  // the standard header before signing, so the no-overwrite condition is enforced
  // by S3 as well as in newer SDKs that serialize the field themselves.
  command.middlewareStack.add((next) => async (args) => {
    args.request.headers['if-none-match'] = '*';
    return next(args);
  }, { step: 'build', name: 'golemConditionalCreate' });
  return command;
}

async function readLimited(body) {
  if (!body) throw new S3ImageError('EMPTY_IMAGE', 'The image has no readable content.');
  if (body instanceof Uint8Array) {
    if (body.byteLength > maxBytes) throw new S3ImageError('IMAGE_TOO_LARGE', 'Images must be 10 MiB or smaller.');
    return Buffer.from(body);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > maxBytes) {
      throw new S3ImageError('IMAGE_TOO_LARGE', 'Images must be 10 MiB or smaller.');
    }
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function checkLength(value) {
  if (value !== undefined && value !== null && Number(value) > maxBytes) {
    throw new S3ImageError('IMAGE_TOO_LARGE', 'Images must be 10 MiB or smaller.');
  }
}

async function readObject(object) {
  try {
    checkLength(object.ContentLength);
    return await readLimited(object.Body);
  } catch (error) {
    object.Body?.destroy?.();
    try { await object.Body?.cancel?.(); } catch { /* The iterator may already have cancelled it. */ }
    if (error instanceof S3ImageError) throw error;
    throw new S3ImageError('S3_UNAVAILABLE', 'The image could not be read from S3. Retry the operation.');
  }
}

async function validateImage(bytes, declaredType) {
  const png = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const webp = bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
  if (!png && !jpeg && !webp) throw new S3ImageError('INVALID_IMAGE', 'Use a JPEG, PNG, or WebP image. SVG and other file types are not accepted.');
  try {
    const image = sharp(bytes, { failOn: 'warning', limitInputPixels: maxPixels }).timeout({ seconds: 5 });
    const metadata = await image.metadata();
    const contentType = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[metadata.format];
    if (!contentType || !metadata.width || !metadata.height || (metadata.pages || 1) !== 1
      || metadata.width * metadata.height > maxPixels) throw new Error('Unsupported dimensions or animation');
    if (declaredType && declaredType !== 'application/octet-stream' && declaredType !== contentType) {
      throw new S3ImageError('IMAGE_TYPE_MISMATCH', 'The attached file type does not match the decoded image.');
    }
    await image.stats(); // Decode the image, not just its header. Stored bytes remain unchanged.
    return { contentType, width: metadata.width, height: metadata.height };
  } catch (error) {
    if (error instanceof S3ImageError) throw error;
    throw new S3ImageError('INVALID_IMAGE', 'The image is corrupt, animated, or exceeds the 20-megapixel limit.');
  }
}

export function createS3ImageService(config = readS3Config(), { client, fetchFn = fetch } = {}) {
  const prefix = config.prefix || 'gallery/';
  if (!prefix.endsWith('/') || !safePath(prefix) || prefix === '') throw new Error('GOLEM_S3_PREFIX must be a relative folder prefix ending in /.');
  const partialCredentials = Boolean(config.accessKeyId) !== Boolean(config.secretAccessKey);
  const configured = Boolean(config.bucket && config.region && !partialCredentials);
  const allowed = new Set(config.allowedUserIds || []);
  let s3 = client;
  function authorize(authInfo) {
    const userId = authInfo?.extra?.userId;
    if (!userId || !allowed.has(userId)) throw new S3ImageError('NOT_AUTHORIZED', 'This Clerk user needs access in GOLEM_S3_ALLOWED_USER_IDS.');
    if (!configured) throw new S3ImageError('NOT_CONFIGURED', 'Configure S3_BUCKET, S3_REGION, and complete S3 credentials or an IAM role on the server.');
    s3 ||= new S3Client({
      region: config.region, maxAttempts: 2,
      ...(config.accessKeyId ? { credentials: {
        accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey,
        ...(config.sessionToken ? { sessionToken: config.sessionToken } : {}),
      } } : {}),
    });
    return userId;
  }
  async function send(command) {
    try { return await s3.send(command, { abortSignal: AbortSignal.timeout(10_000) }); }
    catch (error) {
      if (error.$metadata?.httpStatusCode === 412 || error.name === 'PreconditionFailed') throw error;
      if (error.$metadata?.httpStatusCode === 404 || ['NoSuchKey', 'NotFound'].includes(error.name)) {
        throw new S3ImageError('IMAGE_NOT_FOUND', 'The selected image was not found in the configured folder.');
      }
      throw new S3ImageError('S3_UNAVAILABLE', 'S3 could not complete the request. Check server credentials and bucket permissions; retry uploads with the same requestId and file.');
    }
  }
  function checkKey(key) {
    if (!safePath(key) || !key.startsWith(prefix) || key === prefix) throw new S3ImageError('INVALID_KEY', 'Select an image inside the configured image folder.');
  }
  function publicUrl(key) {
    return `https://${config.bucket}.s3.${config.region}.amazonaws.com/${key.split('/').map(encodeURIComponent).join('/')}`;
  }
  function filename(key, metadata = {}) {
    try { return metadata['original-name'] ? decodeURIComponent(metadata['original-name']) : key.split('/').at(-1); }
    catch { return key.split('/').at(-1); }
  }
  const date = (value) => value ? new Date(value).toISOString() : null;
  async function triggerDeployment() {
    if (!config.buildHookUrl) return 'not-configured';
    try {
      const url = new URL(config.buildHookUrl);
      // This secret comes only from server configuration, never tool arguments.
      if (url.protocol !== 'https:' || url.hostname !== 'api.netlify.com' || url.port
        || url.username || url.password || url.search || url.hash
        || !/^\/build_hooks\/[A-Za-z0-9_-]+$/.test(url.pathname)) return 'failed';
      const response = await fetchFn(url.href, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8_000),
      });
      await response.body?.cancel();
      return response.ok ? 'triggered' : 'failed';
    } catch {
      // An uploaded image remains successful even if the rebuild fails. Never
      // return the secret hook URL or an upstream response body to the caller.
      return 'failed';
    }
  }
  async function download(file) {
    let url = new URL(file.download_url);
    const hosts = new Set(config.downloadHosts || defaultDownloadHosts);
    const signal = AbortSignal.timeout(20_000);
    try {
      for (let hop = 0; hop < 4; hop++) {
        // Regional attachment hosts vary. Match only this documented OpenAI
        // domain at a DNS label boundary; additional configured hosts stay exact.
        const trustedHost = hosts.has(url.hostname)
          || (hosts.has('*.oaiusercontent.com') && url.hostname.endsWith('.oaiusercontent.com'));
        if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash || !trustedHost) {
          throw new S3ImageError('FILE_HOST_NOT_ALLOWED', `Attachment host ${url.hostname} is not approved. Use a ChatGPT attachment; the owner can approve its exact trusted file host on the server if needed.`);
        }
        const response = await fetchFn(url.href, { redirect: 'manual', signal });
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          const location = response.headers.get('location');
          await response.body?.cancel();
          if (!location) break;
          url = new URL(location, url);
          continue; // Validate every redirect before making the next request.
        }
        if (!response.ok) break;
        try { checkLength(response.headers.get('content-length')); }
        catch (error) { await response.body?.cancel(); throw error; }
        return await readLimited(response.body);
      }
      throw new S3ImageError('FILE_UNAVAILABLE', 'The attachment link is expired or unavailable. Reattach the image or refresh its file link.');
    } catch (error) {
      if (error instanceof S3ImageError) throw error;
      throw new S3ImageError('FILE_UNAVAILABLE', 'The attachment could not be downloaded. Reattach the image and retry with the same requestId.');
    }
  }
  return {
    configured,
    canAccess(userId) { return Boolean(configured && userId && allowed.has(userId)); },
    async list(rawInput, authInfo) {
      authorize(authInfo);
      const input = listImagesSchema.parse(rawInput);
      const requestedPrefix = prefix + input.prefix;
      if (!safePath(requestedPrefix)) throw new S3ImageError('INVALID_KEY', 'Use a relative prefix within the configured image folder.');
      const page = await send(new ListObjectsV2Command({ Bucket: config.bucket, Prefix: requestedPrefix, MaxKeys: input.limit, ContinuationToken: input.cursor }));
      const images = (page.Contents || []).filter(({ Key, Size }) => Key && Size && safePath(Key) && Key.startsWith(requestedPrefix)
        && (/\.(?:jpe?g|png|webp)$/i.test(Key) || /^(?:agent\/)?[a-f0-9]{32}$/.test(Key.slice(prefix.length))))
        .map(({ Key, Size, LastModified }) => ({
          key: Key, filename: filename(Key), url: publicUrl(Key), size: Size, lastModified: date(LastModified),
          contentType: /\.png$/i.test(Key) ? 'image/png' : /\.webp$/i.test(Key) ? 'image/webp' : /\.jpe?g$/i.test(Key) ? 'image/jpeg' : null,
          verified: false,
        }));
      return { images, prefix: requestedPrefix, scannedKeys: page.Contents?.length || 0, nextCursor: page.NextContinuationToken || null };
    },
    async get(rawInput, authInfo) {
      authorize(authInfo);
      const { key } = getImageSchema.parse(rawInput);
      checkKey(key);
      const object = await send(new GetObjectCommand({ Bucket: config.bucket, Key: key }));
      const bytes = await readObject(object);
      const image = await validateImage(bytes);
      const preview = await sharp(bytes, { limitInputPixels: maxPixels, failOn: 'warning' })
        .timeout({ seconds: 5 }).rotate().resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' }).jpeg({ quality: 70 }).toBuffer();
      return { key, filename: filename(key, object.Metadata), url: publicUrl(key), size: bytes.length,
        lastModified: date(object.LastModified), verified: true, ...image,
        preview: { data: preview.toString('base64'), mimeType: 'image/jpeg' } };
    },
    async upload(rawInput, authInfo) {
      const userId = authorize(authInfo);
      const input = uploadImageSchema.parse(rawInput);
      const bytes = await download(input.file);
      const image = await validateImage(bytes, input.file.mime_type);
      const name = [...(input.file.file_name || 'image').split(/[\\/]/).at(-1)].slice(0, 100).join('').replace(/[\x00-\x1f\x7f]/g, '') || 'image';
      const requestHash = hash(`${userId}\0${input.requestId}`).slice(0, 32);
      // One fixed key for the actor/request, independent of MIME type or filename.
      // Content-Type serves it correctly even without an extension.
      const key = `${prefix}${requestHash}`;
      const fingerprint = hash(JSON.stringify({ sha256: hash(bytes), name, ...image }));
      let reused = false;
      try {
        await send(conditionalPut({
          Bucket: config.bucket, Key: key, Body: bytes, ContentLength: bytes.length, ContentType: image.contentType,
          Metadata: { 'request-sha256': fingerprint, 'original-name': encodeURIComponent(name) },
        }));
      } catch (error) {
        if (error.$metadata?.httpStatusCode !== 412 && error.name !== 'PreconditionFailed') throw error;
        const existing = await send(new HeadObjectCommand({ Bucket: config.bucket, Key: key }));
        if (existing.Metadata?.['request-sha256'] !== fingerprint || existing.ContentLength !== bytes.length || existing.ContentType !== image.contentType) {
          throw new S3ImageError('REQUEST_CONFLICT', 'This requestId already uploaded a different image or filename. Use a new requestId for a new upload.');
        }
        const stored = await send(new GetObjectCommand({ Bucket: config.bucket, Key: key }));
        if (hash(await readObject(stored)) !== hash(bytes)) {
          throw new S3ImageError('REQUEST_CONFLICT', 'The previously uploaded object has changed. Use a new requestId for a new upload.');
        }
        reused = true;
      }
      const deployment = reused ? 'unchanged' : await triggerDeployment();
      return { key, filename: name, url: publicUrl(key), size: bytes.length,
        lastModified: null, verified: true, reused, deployment, ...image };
    },
  };
}
