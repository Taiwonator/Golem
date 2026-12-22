import packageInfo from '../package.json' with { type: 'json' };
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { contentPrSchema, createContentPrService } from './content-pr.js';
import { ContentPrError } from './github.js';

// A static import lets Netlify's bundler include the version without filesystem I/O.
const { version } = packageInfo;

export const serviceInfo = Object.freeze({
  name: 'golem-mcp',
  version,
  stage: 'content-pr',
  capabilities: ['service-information', 'content-pr-creation'],
  githubConnected: false,
  s3Connected: false,
  authentication: 'clerk-oauth',
});

// One instance per HTTP request: no shared conversation or client state.
export function createServer({ contentPrService = createContentPrService() } = {}) {
  const server = new McpServer(
    { name: serviceInfo.name, version },
    {
      instructions: 'Use get_service_info for connection and caller permission information. '
        + 'Use create_content_pr only when the owner asks to propose new blog or field report content. '
        + 'Keep requestId and fields unchanged when retrying. PR creation never merges or deploys. '
        + 'Clerk OAuth is required; S3 uploads are not implemented.',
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

  return server;
}
