import packageInfo from '../package.json' with { type: 'json' };
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

// A static import lets Netlify's bundler include the version without filesystem I/O.
const { version } = packageInfo;

export const serviceInfo = Object.freeze({
  name: 'golem-mcp',
  version,
  stage: 'connection-test',
  capabilities: ['service-information'],
  githubConnected: false,
  s3Connected: false,
  authentication: 'not-configured',
});

// One instance per HTTP request: no shared conversation or client state.
export function createServer() {
  const server = new McpServer(
    { name: serviceInfo.name, version },
    {
      instructions: 'GOLEM connection prototype. Use get_service_info to test connectivity. '
        + 'Repository access, image storage, and user authentication are not configured.',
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
    async () => ({
      content: [{ type: 'text', text: JSON.stringify(serviceInfo) }],
      structuredContent: { ...serviceInfo, capabilities: [...serviceInfo.capabilities] },
    }),
  );

  return server;
}
