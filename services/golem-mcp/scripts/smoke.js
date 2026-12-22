import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const endpoint = new URL(process.argv[2] || 'http://127.0.0.1:3333/mcp');
const client = new Client({ name: 'golem-smoke-test', version: '0.1.0' });
const token = process.env.GOLEM_MCP_ACCESS_TOKEN;

if (!token) {
  throw new Error('Set GOLEM_MCP_ACCESS_TOKEN to a Clerk OAuth access token for this exact endpoint. Do not use a Clerk session token.');
}

try {
  await client.connect(new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  }));
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(({ name }) => name), ['get_service_info', 'create_content_pr', 'list_images', 'get_image', 'upload_image']);
  const result = await client.callTool({ name: 'get_service_info', arguments: {} });
  assert.equal(result.isError, undefined);
  assert.equal(result.structuredContent?.name, 'golem-mcp');
  assert.equal(typeof result.structuredContent?.githubConfigured, 'boolean');
  assert.equal(typeof result.structuredContent?.s3Configured, 'boolean');
  assert.equal(result.structuredContent?.authentication, 'clerk-oauth');
  console.log('MCP initialisation, tool discovery, and tool call passed.');
  console.log(JSON.stringify(result.structuredContent, null, 2));
} finally {
  await client.close();
}
