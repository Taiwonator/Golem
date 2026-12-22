import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import sharp from 'sharp';
import { S3Client } from '@aws-sdk/client-s3';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createS3ImageService, conditionalPut, readS3Config } from '../src/s3.js';
import { createWebHandler, readNetlifyConfig } from '../src/netlify.js';
import { oauthFixture } from './oauth-fixture.js';

const config = {
  bucket: 'golem-uploads-bucket', region: 'eu-west-2', prefix: 'gallery/',
  allowedUserIds: ['user_test'], downloadHosts: ['files.oaiusercontent.com'],
};
const authInfo = { extra: { userId: 'user_test' } };
const png = await sharp({ create: { width: 2, height: 3, channels: 3, background: '#008800' } }).png().toBuffer();
const file = { file_id: 'file_example', download_url: 'https://files.oaiusercontent.com/attachment?signature=private', file_name: 'Test image.png', mime_type: 'image/png' };
const upload = { requestId: 'image-test-001', file };

function s3Fixture({ bytes = png, response, pages } = {}) {
  const objects = new Map();
  const calls = [];
  const downloads = [];
  const client = { send: async (command) => {
    const input = command.input;
    calls.push({ command: command.constructor.name, input });
    if (command.constructor.name === 'PutObjectCommand') {
      if (objects.has(input.Key)) {
        const error = new Error('Already exists');
        error.name = 'PreconditionFailed'; error.$metadata = { httpStatusCode: 412 };
        throw error;
      }
      objects.set(input.Key, { ...input, Body: Buffer.from(input.Body), LastModified: new Date('2026-12-22T12:00:00Z') });
      return {};
    }
    if (command.constructor.name === 'ListObjectsV2Command') {
      if (pages) return pages[input.ContinuationToken || 'first'];
      return { Contents: [...objects].filter(([key]) => key.startsWith(input.Prefix)).map(([Key, object]) => ({ Key, Size: object.Body.length, LastModified: object.LastModified })) };
    }
    const object = objects.get(input.Key);
    if (!object) { const error = new Error('Missing'); error.name = 'NoSuchKey'; throw error; }
    return { ...object, ContentLength: object.Body.length };
  } };
  const fetchFn = async (url, options) => {
    downloads.push({ url, options });
    return response ? response(url, options) : new Response(bytes);
  };
  return { objects, calls, downloads, client, fetchFn, service: () => createS3ImageService(config, { client, fetchFn }) };
}

test('upload validates bytes, stores under the image prefix, and returns a stable image URL', async () => {
  const fixture = s3Fixture();
  const result = await fixture.service().upload(upload, authInfo);
  assert.equal(result.contentType, 'image/png');
  assert.equal(result.width, 2); assert.equal(result.height, 3);
  assert.match(result.key, /^gallery\/[a-f0-9]{32}$/);
  assert.equal(result.url, `https://golem-uploads-bucket.s3.eu-west-2.amazonaws.com/${result.key}`);
  assert.equal(result.verified, true);
  assert.equal(result.reused, false);
  assert.equal(result.url.includes('?'), false);
  const put = fixture.calls.find(({ command }) => command === 'PutObjectCommand').input;
  assert.equal(put.IfNoneMatch, '*');
  assert.equal(put.ContentType, 'image/png');
  assert.equal(put.ACL, undefined);
  assert.equal(put.Bucket, config.bucket);
  assert.deepEqual(put.Body, png);
  assert.equal(fixture.downloads[0].options.headers, undefined); // No Clerk or AWS credentials forwarded.
  assert.equal(JSON.stringify(result).includes('signature=private'), false);
});

test('SDK sends and signs the actual no-overwrite header with the installed AWS version', async () => {
  let sent;
  const client = new S3Client({
    region: config.region, credentials: { accessKeyId: 'test-access', secretAccessKey: 'test-secret' },
    requestHandler: { handle: async (request) => {
      sent = request;
      return { response: { statusCode: 200, headers: { etag: '"test"' }, body: Readable.from([]) } };
    } },
  });
  try {
    await client.send(conditionalPut({ Bucket: config.bucket, Key: 'gallery/test', Body: png, ContentType: 'image/png' }));
    assert.equal(sent.headers['if-none-match'], '*');
    assert.ok(sent.headers.authorization.includes('if-none-match'));
  } finally { client.destroy(); }
});

test('new gallery uploads request a rebuild, while concurrent retries leave the deployment unchanged', async () => {
  const fixture = s3Fixture();
  const hookUrl = 'https://api.netlify.com/build_hooks/test-secret-hook';
  const hooks = [];
  const service = () => createS3ImageService({ ...config, buildHookUrl: hookUrl }, {
    client: fixture.client,
    fetchFn: async (url, options) => {
      if (url === hookUrl) {
        assert.equal(fixture.objects.size, 1); // Rebuild only after S3 succeeds.
        hooks.push(options);
        return new Response('accepted');
      }
      return fixture.fetchFn(url, options);
    },
  });
  const results = await Promise.all(Array.from({ length: 4 }, () => service().upload(upload, authInfo)));
  assert.equal(hooks.length, 1);
  assert.equal(hooks[0].method, 'POST');
  assert.equal(hooks[0].redirect, 'error');
  assert.equal(hooks[0].headers, undefined);
  assert.equal(results.filter(({ deployment }) => deployment === 'triggered').length, 1);
  assert.equal(results.filter(({ deployment }) => deployment === 'unchanged').length, 3);
  assert.ok(results.every(({ key }) => /^gallery\/[a-f0-9]{32}$/.test(key)));
  assert.equal(JSON.stringify(results).includes('test-secret-hook'), false);
  await assert.rejects(service().upload({ ...upload, file: { ...file, file_name: 'changed.png' } }, authInfo), { code: 'REQUEST_CONFLICT' });
  await assert.rejects(service().upload(upload, { extra: { userId: 'other' } }), { code: 'NOT_AUTHORIZED' });
  assert.equal(hooks.length, 1);
});

test('build hook failures preserve successful uploads and never expose hook credentials', async () => {
  for (const mode of ['http-error', 'network-error', 'invalid-url']) {
    const fixture = s3Fixture();
    const hookUrl = mode === 'invalid-url' ? 'https://untrusted.example/build_hooks/test-secret-hook' : 'https://api.netlify.com/build_hooks/test-secret-hook';
    let hookCalls = 0;
    const service = createS3ImageService({ ...config, buildHookUrl: hookUrl }, {
      client: fixture.client,
      fetchFn: async (url, options) => {
        if (url === file.download_url) return fixture.fetchFn(url, options);
        hookCalls++;
        if (mode === 'network-error') throw new Error(hookUrl);
        return new Response(hookUrl, { status: 500 });
      },
    });
    const result = await service.upload(upload, authInfo);
    assert.equal(result.deployment, 'failed');
    assert.equal(result.verified, true);
    assert.equal(fixture.objects.size, 1);
    assert.equal(hookCalls, mode === 'invalid-url' ? 0 : 1);
    assert.equal(JSON.stringify(result).includes('test-secret-hook'), false);
  }
  const fixture = s3Fixture();
  assert.equal((await fixture.service().upload(upload, authInfo)).deployment, 'not-configured');
  assert.equal(fixture.downloads.length, 1);
});

test('retries and concurrent uploads across fresh service instances reuse one object', async () => {
  const fixture = s3Fixture();
  const results = await Promise.all(Array.from({ length: 4 }, () => fixture.service().upload(upload, authInfo)));
  assert.equal(fixture.objects.size, 1);
  assert.equal(results.filter(({ reused }) => !reused).length, 1);
  assert.ok(results.every(({ key }) => key === results[0].key));
  await assert.rejects(fixture.service().upload({ ...upload, file: { ...file, file_name: 'another.png' } }, authInfo), { code: 'REQUEST_CONFLICT' });
  // Preserving metadata while changing the object must not fool an idempotent retry.
  fixture.objects.get(results[0].key).Body = Buffer.alloc(png.length);
  await assert.rejects(fixture.service().upload(upload, authInfo), { code: 'REQUEST_CONFLICT' });
});

test('file inputs work without optional name or MIME fields, including a refreshed attachment ID', async () => {
  const fixture = s3Fixture();
  const minimal = { requestId: upload.requestId, file: { download_url: file.download_url, file_id: file.file_id } };
  const initial = await fixture.service().upload(minimal, authInfo);
  assert.equal(initial.filename, 'image');
  const retry = await fixture.service().upload({ ...minimal, file: { ...minimal.file, file_id: 'file_refreshed' } }, authInfo);
  assert.equal(retry.reused, true);
  assert.equal(retry.key, initial.key);
});

test('list preserves pagination and filters non-image candidates without losing the next cursor', async () => {
  const fixture = s3Fixture({ pages: {
    first: { Contents: [{ Key: 'gallery/readme.txt', Size: 3 }], NextContinuationToken: 'next-page' },
    'next-page': { Contents: [{ Key: 'gallery/old photo.jpg', Size: 100, LastModified: new Date('2026-12-22') }] },
  } });
  const first = await fixture.service().list({ limit: 1 }, authInfo);
  assert.deepEqual(first.images, []);
  assert.equal(first.nextCursor, 'next-page');
  assert.equal(first.scannedKeys, 1);
  const next = await fixture.service().list({ cursor: first.nextCursor, limit: 1 }, authInfo);
  assert.equal(next.images[0].url.endsWith('/gallery/old%20photo.jpg'), true);
  assert.equal(next.images[0].verified, false);
  assert.equal(next.nextCursor, null);
  assert.equal(fixture.calls[1].input.ContinuationToken, 'next-page');
  assert.equal(fixture.calls[1].input.Prefix, 'gallery/');
  assert.equal(fixture.calls[1].input.MaxKeys, 1);
});

test('uploaded objects are browsable and get_image verifies actual dimensions and content', async () => {
  const fixture = s3Fixture();
  const uploaded = await fixture.service().upload(upload, authInfo);
  const listed = await fixture.service().list({}, authInfo);
  assert.equal(listed.images[0].key, uploaded.key);
  const selected = await fixture.service().get({ key: uploaded.key }, authInfo);
  assert.equal(selected.filename, file.file_name);
  assert.equal(selected.contentType, 'image/png');
  assert.equal(selected.verified, true);
  assert.equal(selected.width, 2); assert.equal(selected.height, 3);
  await assert.rejects(fixture.service().get({ key: 'gallery/missing.png' }, authInfo), { code: 'IMAGE_NOT_FOUND' });
});

test('permissions, configuration and key restrictions are enforced before storage or attachment access', async () => {
  const fixture = s3Fixture();
  for (const operation of [
    (auth) => fixture.service().list({}, auth),
    (auth) => fixture.service().get({ key: 'gallery/test.png' }, auth),
    (auth) => fixture.service().upload(upload, auth),
  ]) {
    await assert.rejects(operation({ extra: { userId: 'someone_else' } }), { code: 'NOT_AUTHORIZED' });
  }
  const missing = createS3ImageService({ ...config, bucket: undefined }, fixture);
  await assert.rejects(missing.list({}, authInfo), { code: 'NOT_CONFIGURED' });
  for (const key of ['videos/test.png', 'gallery/../secret.png', '/gallery/test.png']) {
    await assert.rejects(fixture.service().get({ key }, authInfo), { code: 'INVALID_KEY' });
  }
  await assert.rejects(fixture.service().list({ prefix: '../' }, authInfo), { code: 'INVALID_KEY' });
  assert.equal(fixture.calls.length, 0); assert.equal(fixture.downloads.length, 0);
  assert.equal(createS3ImageService({ ...config, accessKeyId: 'partial' }, fixture).configured, false);
  assert.equal(readS3Config({ S3_BUCKET: config.bucket, S3_REGION: config.region }).prefix, 'gallery/');
});

test('default attachment domain rule supports changing regional hosts and rejects lookalikes and unsafe redirects', async () => {
  const defaults = readS3Config({ S3_BUCKET: config.bucket, S3_REGION: config.region, GOLEM_S3_ALLOWED_USER_IDS: 'user_test' });
  assert.ok(readS3Config({ GOLEM_S3_FILE_DOWNLOAD_HOSTS: 'extra.example' }).downloadHosts.includes('*.oaiusercontent.com'));
  for (const settings of [defaults, { ...config, downloadHosts: undefined }]) {
    const fixture = s3Fixture();
    const service = createS3ImageService(settings, fixture);
    for (const [index, host] of ['sdmntprukwest.oaiusercontent.com', 'another-region.oaiusercontent.com', 'files.oaiusercontent.com', 'files.openai.com'].entries()) {
      const result = await service.upload({ ...upload, requestId: `regional-upload-${index}`, file: { ...file, download_url: `https://${host}/attachment` } }, authInfo);
      assert.equal(result.verified, true);
    }
    const fetched = fixture.downloads.length;
    for (const download_url of [
      'https://oaiusercontent.com.example.org/image', 'https://fakeoaiusercontent.com/image',
      'https://oaiusercontent.com/image', 'https://other.openai.com/image',
      'http://sdmntprukwest.oaiusercontent.com/image', 'https://sdmntprukwest.oaiusercontent.com:444/image',
      'https://user:password@sdmntprukwest.oaiusercontent.com/image',
    ]) {
      await assert.rejects(service.upload({ ...upload, file: { ...file, download_url } }, authInfo), { code: 'FILE_HOST_NOT_ALLOWED' });
    }
    assert.equal(fixture.downloads.length, fetched);
  }
  const redirect = s3Fixture({ response: (url) => new URL(url).hostname === 'files.oaiusercontent.com'
    ? new Response(null, { status: 302, headers: { Location: 'https://sdmntprukwest.oaiusercontent.com/image' } })
    : new Response(png) });
  assert.equal((await createS3ImageService(defaults, redirect).upload(upload, authInfo)).verified, true);
  assert.equal(redirect.downloads.length, 2);
  const unsafe = s3Fixture({ response: () => new Response(null, { status: 302, headers: { Location: 'https://oaiusercontent.com.example.org/private' } }) });
  await assert.rejects(createS3ImageService(defaults, unsafe).upload(upload, authInfo), { code: 'FILE_HOST_NOT_ALLOWED' });
  assert.equal(unsafe.downloads.length, 1);
  assert.equal(unsafe.calls.length, 0);
});

test('attachment host restrictions and redirects prevent arbitrary URL fetching', async () => {
  const fixture = s3Fixture();
  for (const download_url of ['http://files.oaiusercontent.com/image', 'https://127.0.0.1/image', 'https://untrusted.example/image', 'https://files.oaiusercontent.com:444/image', 'https://user:password@files.oaiusercontent.com/image']) {
    await assert.rejects(fixture.service().upload({ ...upload, file: { ...file, download_url } }, authInfo), { code: 'FILE_HOST_NOT_ALLOWED' });
  }
  assert.equal(fixture.downloads.length, 0);
  const redirect = s3Fixture({ response: () => new Response(null, { status: 302, headers: { Location: 'https://127.0.0.1/private' } }) });
  await assert.rejects(redirect.service().upload(upload, authInfo), { code: 'FILE_HOST_NOT_ALLOWED' });
  assert.equal(redirect.downloads.length, 1);
  assert.equal(redirect.calls.length, 0);
  const expired = s3Fixture({ response: () => new Response(null, { status: 403 }) });
  await assert.rejects(expired.service().upload(upload, authInfo), { code: 'FILE_UNAVAILABLE' });
});

test('bad signatures, corrupt images, MIME mismatches, and byte/pixel limits reject before upload', async () => {
  const invalidCases = [
    [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'INVALID_IMAGE'],
    [Buffer.from('not an image'), 'INVALID_IMAGE'],
    [png.subarray(0, 20), 'INVALID_IMAGE'],
  ];
  for (const [bytes, code] of invalidCases) {
    const fixture = s3Fixture({ bytes });
    await assert.rejects(fixture.service().upload(upload, authInfo), { code });
    assert.equal(fixture.calls.length, 0);
  }
  const wrongType = s3Fixture();
  await assert.rejects(wrongType.service().upload({ ...upload, file: { ...file, mime_type: 'image/jpeg' } }, authInfo), { code: 'IMAGE_TYPE_MISMATCH' });
  for (const response of [
    () => new Response(png, { headers: { 'Content-Length': String(11 * 1024 * 1024) } }),
    () => new Response(Buffer.alloc(10 * 1024 * 1024 + 1)),
  ]) {
    const fixture = s3Fixture({ response });
    await assert.rejects(fixture.service().upload(upload, authInfo), { code: 'IMAGE_TOO_LARGE' });
    assert.equal(fixture.calls.length, 0);
  }
  const large = await sharp({ create: { width: 5000, height: 4001, channels: 3, background: '#ffffff' } }).png().toBuffer();
  const fixture = s3Fixture({ bytes: large });
  await assert.rejects(fixture.service().upload(upload, authInfo), { code: 'INVALID_IMAGE' });
  assert.equal(fixture.calls.length, 0);
});

test('JPEG and WebP uploads are decoded and keep their real content types', async () => {
  for (const [format, mime] of [['jpeg', 'image/jpeg'], ['webp', 'image/webp']]) {
    const bytes = await sharp(png)[format]().toBuffer();
    const fixture = s3Fixture({ bytes });
    const result = await fixture.service().upload({ ...upload, file: { ...file, mime_type: mime } }, authInfo);
    assert.equal(result.contentType, mime);
    assert.equal(result.width, 2);
  }
});

test('MCP advertises the exact ChatGPT file schema and supports authenticated image operations', async () => {
  const fixture = s3Fixture();
  const oauth = oauthFixture();
  const token = await oauth.sign();
  const handler = createWebHandler({ ...readNetlifyConfig({}), oauth: oauth.oauth, s3Service: fixture.service() });
  const client = new Client({ name: 's3-tool-test', version: '0.1.0' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(oauth.resource), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
      fetch: (input, init) => handler(new Request(input, init)),
    }));
    const { tools } = await client.listTools();
    const descriptor = tools.find(({ name }) => name === 'upload_image');
    assert.deepEqual(descriptor._meta['openai/fileParams'], ['file']);
    const schema = descriptor.inputSchema.properties.file;
    assert.deepEqual(Object.keys(schema.properties).sort(), ['download_url', 'file_id', 'file_name', 'mime_type']);
    assert.deepEqual(schema.required.sort(), ['download_url', 'file_id']);
    assert.equal(descriptor.annotations.readOnlyHint, false);
    const info = await client.callTool({ name: 'get_service_info', arguments: {} });
    assert.equal(info.structuredContent.canAccessImages, true);
    const uploaded = await client.callTool({ name: 'upload_image', arguments: upload });
    assert.equal(uploaded.isError, undefined);
    const selected = await client.callTool({ name: 'get_image', arguments: { key: uploaded.structuredContent.key } });
    assert.equal(selected.structuredContent.verified, true);
    assert.equal(selected.structuredContent.preview, undefined);
    const preview = selected.content.find(({ type }) => type === 'image');
    assert.equal(preview.mimeType, 'image/jpeg');
    assert.equal((await sharp(Buffer.from(preview.data, 'base64')).metadata()).width, 2);
    const page = await client.callTool({ name: 'list_images', arguments: {} });
    assert.equal(page.structuredContent.images.length, 1);
  } finally { await client.close(); }
});
