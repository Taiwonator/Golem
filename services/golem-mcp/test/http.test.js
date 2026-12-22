import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { createServer as createHttpServer } from 'node:http';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp, readConfig } from '../src/app.js';
import { oauthFixture } from './oauth-fixture.js';

async function start(t, options) {
  const listener = createHttpServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  t.after(() => new Promise((resolve) => {
    listener.close(resolve);
    listener.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${listener.address().port}`;
  const fixture = oauthFixture(`${base}/mcp`);
  listener.on('request', createApp({ ...options, oauth: fixture.oauth }));
  return { base, accessToken: await fixture.sign() };
}

test('SDK clients initialise, discover, and call the isolated read-only tool', async (t) => {
  const { base, accessToken } = await start(t);
  // Multiple clients use the stateless endpoint independently.
  await Promise.all([1, 2].map(async (number) => {
    const client = new Client({ name: `golem-test-${number}`, version: '0.1.0' });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
      }));
      const { tools } = await client.listTools();
      assert.deepEqual(tools.map(({ name }) => name), ['get_service_info', 'create_content_pr', 'list_images', 'get_image', 'upload_image']);
      assert.equal(tools[0].annotations.readOnlyHint, true);
      const result = await client.callTool({ name: 'get_service_info', arguments: {} });
      assert.equal(result.isError, undefined);
      assert.equal(result.structuredContent.name, 'golem-mcp');
      assert.equal(result.structuredContent.githubConnected, false);
      assert.equal(result.structuredContent.s3Connected, false);
      assert.equal(result.structuredContent.authentication, 'clerk-oauth');
      assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
      const unknown = await client.callTool({ name: 'publish_content', arguments: {} });
      assert.equal(unknown.isError, true);
    } finally {
      await client.close();
    }
  }));
});

test('rejects untrusted Host and Origin headers', async (t) => {
  const { base } = await start(t);
  // Node fetch can normalise Host; use a raw HTTP request to test the actual header.
  const hostStatus = await new Promise((resolve, reject) => {
    const req = request(`${base}/health`, { headers: { Host: 'untrusted.example' } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end();
  });
  assert.equal(hostStatus, 403);
  const originResponse = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { Origin: 'https://untrusted.example', 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(originResponse.status, 403);
});

test('allows an explicitly configured browser origin', async (t) => {
  const { base } = await start(t, { allowedOrigins: ['http://localhost:6274'] });
  const response = await fetch(`${base}/health`, { headers: { Origin: 'http://localhost:6274' } });
  assert.equal(response.status, 200);
});

test('health, unsupported methods, malformed bodies, and body limits', async (t) => {
  const { base, accessToken } = await start(t);
  const health = await fetch(`${base}/health`);
  assert.deepEqual(await health.json(), { status: 'ok', service: 'golem-mcp' });
  assert.equal(health.headers.get('cache-control'), 'no-store');
  for (const method of ['GET', 'DELETE']) {
    const response = await fetch(`${base}/mcp`, { method });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'POST');
  }
  const malformed = await fetch(`${base}/mcp`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{broken',
  });
  assert.equal(malformed.status, 400);
  assert.deepEqual(await malformed.json(), { error: 'Invalid request body.' });
  const oversized = await fetch(`${base}/mcp`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: 'a'.repeat(110 * 1024) }),
  });
  assert.equal(oversized.status, 413);
  assert.equal((await fetch(`${base}/missing`)).status, 404);
  const unauthenticated = await fetch(`${base}/mcp`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal(unauthenticated.status, 401);
  const metadata = await fetch(`${base}/.well-known/oauth-protected-resource/mcp`);
  assert.equal(metadata.status, 200);
  assert.equal((await metadata.json()).resource, `${base}/mcp`);
});

test('refuses accidental public binding and invalid startup configuration', () => {
  assert.throws(() => createApp({ host: '0.0.0.0' }), /ALLOWED_HOSTS/);
  assert.doesNotThrow(() => createApp({ host: '0.0.0.0', allowedHosts: ['mcp.example.com'] }));
  assert.throws(() => createApp({ allowedOrigins: ['*'] }));
  assert.throws(() => createApp({ allowedOrigins: ['https://example.com/path'] }));
  for (const port of ['', '0', '65536', 'not-a-port', '3.5']) {
    assert.throws(() => readConfig({ PORT: port }), /PORT/);
  }
});
