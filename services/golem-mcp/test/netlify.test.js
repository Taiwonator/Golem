import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createWebHandler, readNetlifyConfig } from '../src/netlify.js';
import { oauthFixture } from './oauth-fixture.js';

const fixture = oauthFixture();
const accessToken = await fixture.sign();
const configForTest = (env = {}) => ({ ...readNetlifyConfig(env), oauth: fixture.oauth });

const endpoint = 'https://golemoutreach.org/mcp';
const protocolHeaders = {
  'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
  Authorization: `Bearer ${accessToken}`,
};

test('deployed function exposes discovery publicly and challenges unauthenticated calls', async () => {
  const { default: handler, config } = await import('../../../netlify/functions/mcp.mjs');
  assert.deepEqual(config, { path: ['/mcp', '/.well-known/oauth-protected-resource/mcp'] });
  const metadata = await handler(new Request('https://golemoutreach.org/.well-known/oauth-protected-resource/mcp'));
  assert.equal(metadata.status, 200);
  assert.equal((await metadata.json()).resource, endpoint);
  const response = await handler(post('{}', { 'Content-Type': 'application/json' }));
  assert.equal(response.status, 401);
  assert.match(response.headers.get('www-authenticate'), /oauth-protected-resource\/mcp/);
});

function post(body, headers = protocolHeaders) {
  return new Request(endpoint, { method: 'POST', headers, body });
}

test('Netlify handler supports the real MCP client without a persistent server', async () => {
  const handler = createWebHandler(configForTest());
  await Promise.all([1, 2].map(async (number) => {
    const client = new Client({ name: `netlify-test-${number}`, version: '0.1.0' });
    const statuses = [];
    const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
      requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
      fetch: async (input, init) => {
        const response = await handler(new Request(input, init));
        statuses.push(response.status);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.equal(response.headers.get('mcp-session-id'), null);
        return response;
      },
    });
    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      assert.deepEqual(tools.map(({ name }) => name), ['get_service_info', 'create_content_pr', 'list_images', 'get_image', 'upload_image']);
      const result = await client.callTool({ name: 'get_service_info', arguments: {} });
      assert.equal(result.isError, undefined);
      assert.equal(result.structuredContent.name, 'golem-mcp');
      assert.equal(result.structuredContent.githubConnected, false);
      assert.equal(result.structuredContent.s3Connected, false);
      // Repeat after cleanup to detect leaked/closed state between invocations.
      const repeated = await client.callTool({ name: 'get_service_info', arguments: {} });
      assert.deepEqual(repeated, result);
      assert.ok(statuses.includes(202)); // Initialised notification has no response body.
      const unknown = await client.callTool({ name: 'create_content_pr', arguments: {} });
      assert.equal(unknown.isError, true);
    } finally {
      await client.close();
    }
  }));
});

test('Netlify handler rejects unsupported methods instead of opening SSE', async () => {
  const handler = createWebHandler(configForTest());
  for (const method of ['GET', 'DELETE', 'PUT', 'OPTIONS', 'HEAD']) {
    const response = await handler(new Request(endpoint, { method }));
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'POST');
  }
});

test('Netlify handler validates host and browser origin, including preview hosts', async () => {
  const handler = createWebHandler(configForTest({
    DEPLOY_PRIME_URL: 'https://deploy-preview-12--golem.netlify.app',
    GOLEM_MCP_ALLOWED_ORIGINS: 'https://chatgpt.com',
  }));
  assert.equal((await handler(new Request('https://untrusted.example/mcp'))).status, 403);
  assert.equal((await handler(new Request(endpoint, { headers: { Origin: 'https://untrusted.example' } }))).status, 403);
  // 405 proves these requests passed host/origin checks, without requiring valid MCP bodies.
  assert.equal((await handler(new Request(endpoint, { headers: { Origin: 'https://chatgpt.com' } }))).status, 405);
  assert.equal((await handler(new Request('https://deploy-preview-12--golem.netlify.app/mcp'))).status, 405);
  assert.throws(() => createWebHandler({ allowedHosts: ['golemoutreach.org'], allowedOrigins: ['*'] }));
});

test('Netlify handler rejects malformed, oversized, and invalid protocol requests', async () => {
  const handler = createWebHandler(configForTest());
  const malformed = await handler(post('{broken'));
  assert.equal(malformed.status, 400);
  assert.equal(malformed.headers.get('cache-control'), 'no-store');
  const oversized = await handler(post(JSON.stringify({ data: 'a'.repeat(110 * 1024) })));
  assert.equal(oversized.status, 413);
  const invalid = await handler(post(JSON.stringify({ not: 'json-rpc' })));
  assert.equal(invalid.status, 400);
  const wrongAccept = await handler(post('{}', { ...protocolHeaders, Accept: 'application/json' }));
  assert.equal(wrongAccept.status, 406);
});
