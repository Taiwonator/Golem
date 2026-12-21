import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const endpoint = new URL(process.argv[2] || 'http://127.0.0.1:3333/mcp');
const client = new Client({ name: 'golem-smoke-test', version: '0.1.0' });

try {
  await client.connect(new StreamableHTTPClientTransport(endpoint));
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(({ name }) => name), ['get_service_info']);
  const result = await client.callTool({ name: 'get_service_info', arguments: {} });
  assert.equal(result.isError, undefined);
  assert.equal(result.structuredContent?.name, 'golem-mcp');
  assert.equal(result.structuredContent?.githubConnected, false);
  assert.equal(result.structuredContent?.s3Connected, false);
  console.log('MCP initialisation, tool discovery, and tool call passed.');
  console.log(JSON.stringify(result.structuredContent, null, 2));
} finally {
  await client.close();
}
