import packageInfo from '../package.json' with { type: 'json' };
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { contentPrSchema, createContentPrService } from './content-pr.js';
import { ContentPrError } from './github.js';
import {
  createS3ImageService, S3ImageError, listImagesSchema, getImageSchema, uploadImageSchema,
  imageSchema, listImagesOutputSchema,
} from './s3.js';

// A static import lets Netlify's bundler include the version without filesystem I/O.
const { version } = packageInfo;

export const serviceInfo = Object.freeze({
  name: 'golem-mcp',
  version,
  stage: 'content-and-images',
  capabilities: ['service-information', 'content-pr-creation', 'image-browsing', 'image-upload'],
  githubConnected: false,
  s3Connected: false,
  authentication: 'clerk-oauth',
});

// One instance per HTTP request: no shared conversation or client state.
export function createServer({ contentPrService = createContentPrService(), s3Service = createS3ImageService() } = {}) {
  const server = new McpServer(
    { name: serviceInfo.name, version },
    {
      instructions: 'Use get_service_info for connection and caller permission information. '
        + 'Use create_content_pr only when the owner asks to propose new blog or field report content. '
        + 'Keep requestId and fields unchanged when retrying. PR creation never merges or deploys. '
        + 'Use list_images and get_image to select images. Use upload_image with a user-attached '
        + 'file supplied by ChatGPT; never invent a download URL. Reuse requestId on upload retries. '
        + 'Use the returned stable S3 url in content, never an attachment download_url. Clerk OAuth is required.',
    },
  );

  server.registerTool(
    'get_service_info',
    {
      title: 'GOLEM service information',
      description: 'Check the GOLEM MCP connection and its implemented capabilities. '
        + 'Returns public service information only; does not read or modify site content.',
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (_input, extra) => {
      const userId = extra.authInfo?.extra?.userId;
      const info = {
        ...serviceInfo, capabilities: [...serviceInfo.capabilities],
        currentUserId: userId || null,
        githubConnected: contentPrService.configured ? null : false,
        githubConfigured: contentPrService.configured,
        githubConnectionStatus: contentPrService.configured ? 'configured-not-checked' : 'not-configured',
        canCreateContentPr: contentPrService.canCreate(userId),
        s3Connected: s3Service.configured ? null : false,
        s3Configured: s3Service.configured,
        s3ConnectionStatus: s3Service.configured ? 'configured-not-checked' : 'not-configured',
        canAccessImages: s3Service.canAccess(userId),
      };
      return { content: [{ type: 'text', text: JSON.stringify(info) }], structuredContent: info };
    },
  );

  server.registerTool('create_content_pr', {
    title: 'Create a GOLEM content pull request',
    description: 'Propose a NEW blog article or field report in Taiwonator/Golem. Uses an existing '
      + 'S3 image URL as a blog hero or report thumbnail. Creates a draft PR by default with '
      + 'publication-ready content; owner review and merge are required to publish. No overwrites, '
      + 'code edits, merges, or image uploads. Generate requestId once and reuse unchanged fields on retries.',
    inputSchema: contentPrSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, async (input, extra) => {
    try {
      const result = await contentPrService.create(input, extra.authInfo);
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
    } catch (error) {
      const result = error instanceof ContentPrError
        ? { code: error.code, message: error.message }
        : { code: 'INTERNAL_ERROR', message: 'PR creation could not complete. Retry with the same requestId and unchanged fields.' };
      return { isError: true, content: [{ type: 'text', text: JSON.stringify(result) }] };
    }
  });

  const imageHandler = (operation) => async (input, extra) => {
    try {
      const { preview, ...result } = await s3Service[operation](input, extra.authInfo);
      const content = [{ type: 'text', text: JSON.stringify(result) }];
      if (preview) content.push({ type: 'image', ...preview });
      return { content, structuredContent: result };
    } catch (error) {
      const result = error instanceof S3ImageError
        ? { code: error.code, message: error.message }
        : { code: 'IMAGE_OPERATION_FAILED', message: 'The image operation could not complete. Retry uploads with the same requestId and file.' };
      return { isError: true, content: [{ type: 'text', text: JSON.stringify(result) }] };
    }
  };
  server.registerTool('list_images', {
    title: 'Browse GOLEM images',
    description: 'List one page of existing S3 image candidates, with stable URLs. Prefix filtering is case-sensitive and relative to the configured gallery/ folder. Follow nextCursor even if a page has no images. Listing is filename-based; use get_image to verify image bytes and dimensions.',
    inputSchema: listImagesSchema, outputSchema: listImagesOutputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, imageHandler('list'));
  server.registerTool('get_image', {
    title: 'Inspect a GOLEM image',
    description: 'Inspect an existing S3 image with a small visual preview and return its stable URL, actual content type, dimensions, and size. Use the exact key from list_images; images must be JPEG/PNG/WebP, at most 10 MiB and 20 megapixels.',
    inputSchema: getImageSchema, outputSchema: imageSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, imageHandler('get'));
  server.registerTool('upload_image', {
    title: 'Upload a GOLEM image',
    description: 'Upload a user-attached JPEG, PNG, or WebP from ChatGPT to the S3 gallery folder (10 MiB, 20 megapixels maximum). Returns a stable image URL and deployment status. A new upload triggers a gallery rebuild when the server build hook is configured; triggered means requested, not deployed. If deployment failed, the image is still uploaded and an owner must trigger the build manually. Generate requestId once and reuse the same ID/file on retries. Existing objects are never overwritten. The configured bucket delivery policy applies to the uploaded image.',
    inputSchema: uploadImageSchema, outputSchema: imageSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    _meta: { 'openai/fileParams': ['file'] },
  }, imageHandler('upload'));

  return server;
}
