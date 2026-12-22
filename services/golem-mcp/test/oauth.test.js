import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { generateKeyPair, exportJWK } from 'jose';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { auth } from '@modelcontextprotocol/sdk/client/auth.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createWebHandler, readNetlifyConfig } from '../src/netlify.js';
import {
  createOAuth, defaultIssuer, defaultResource, protectedResourceMetadataUrl,
  authorizationServerMetadataUrl, readOAuthConfig,
} from '../src/oauth.js';
import { oauthFixture } from './oauth-fixture.js';

const endpoint = defaultResource;
const metadataUrl = protectedResourceMetadataUrl(endpoint);
const body = JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_service_info', arguments: {} } });
function call(token, resource = endpoint) {
  return new Request(resource, {
    method: 'POST', body,
    headers: {
      'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
}
const handlerFor = (fixture) => createWebHandler({ ...readNetlifyConfig({}), oauth: fixture.oauth });

test('metadata is public, path-derived, exact per resource, and references the Clerk issuer', async () => {
  const alias = 'https://www.golemoutreach.org/mcp';
  const fixture = oauthFixture(endpoint, { resources: [endpoint, alias] });
  const handler = handlerFor(fixture);
  for (const resource of [endpoint, alias]) {
    const response = await handler(new Request(protectedResourceMetadataUrl(resource)));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      resource, authorization_servers: [defaultIssuer],
      scopes_supported: ['profile'], bearer_methods_supported: ['header'],
    });
  }
  assert.deepEqual(fixture.requests, []); // Discovery document itself needs neither sign-in nor network access.
  assert.equal(authorizationServerMetadataUrl(defaultIssuer), `${defaultIssuer}/.well-known/oauth-authorization-server`);
  assert.equal(authorizationServerMetadataUrl('https://issuer.example/tenant'),
    'https://issuer.example/.well-known/oauth-authorization-server/tenant');
  assert.equal(protectedResourceMetadataUrl('https://example.com/nested/mcp'),
    'https://example.com/.well-known/oauth-protected-resource/nested/mcp');
  const wrongAudience = await handler(call(await fixture.sign(), alias));
  assert.equal(wrongAudience.status, 401);
  const rightAudience = await handler(call(await fixture.sign({ aud: alias }), alias));
  assert.equal(rightAudience.status, 200);
  assert.equal((await handler(call(await fixture.sign(), `${endpoint}/`))).status, 404);
});

test('missing, expired, wrong-audience, wrong-issuer, session, and forged tokens are rejected', async (t) => {
  const fixture = oauthFixture();
  const handler = handlerFor(fixture);
  const otherKeys = await generateKeyPair('RS256');
  const cases = [
    ['missing', undefined],
    ['expired', await fixture.sign({ exp: Math.floor(Date.now() / 1000) - 1 })],
    ['not yet valid', await fixture.sign({ nbf: Math.floor(Date.now() / 1000) + 300 })],
    ['wrong audience', await fixture.sign({ aud: 'https://other.example/mcp' })],
    ['missing audience', await fixture.sign({ aud: undefined })],
    ['missing expiry', await fixture.sign({ exp: undefined })],
    ['wrong issuer', await fixture.sign({ iss: 'https://another.clerk.accounts.dev' })],
    ['session token signed by the same instance key', await fixture.sign({ sid: 'sess_test' }, { typ: 'JWT' })],
    ['ID token signed by the same instance key', await fixture.sign({}, { typ: 'JWT' })],
    ['forged signature with plausible claims', await fixture.sign({}, {}, otherKeys.privateKey)],
    ['malformed', 'not-a-token'],
  ];
  for (const [name, token] of cases) {
    await t.test(name, async () => {
      const response = await handler(call(token));
      assert.equal(response.status, 401);
      const challenge = response.headers.get('www-authenticate');
      assert.ok(challenge.includes(`resource_metadata="${metadataUrl}"`));
      assert.equal(challenge.includes('invalid_token'), Boolean(token));
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal((await response.json()).error.code, -32001);
    });
  }
  const cookieOnly = call();
  cookieOnly.headers.set('Cookie', `__session=${await fixture.sign()}`);
  assert.equal((await handler(cookieOnly)).status, 401);
  assert.equal((await handler(call(await fixture.sign()))).status, 200);
});

test('live Clerk-issued OAuth grant can call the deployed MCP', {
  skip: process.env.GOLEM_MCP_LIVE_TEST !== '1', timeout: 30_000,
}, async () => {
  // Obtain this token through a real Clerk sign-in, never from a session cookie.
  const token = process.env.GOLEM_MCP_ACCESS_TOKEN;
  assert.ok(token, 'Set GOLEM_MCP_ACCESS_TOKEN privately before enabling the live test.');
  const { issuer, resources } = readOAuthConfig();
  const resource = resources[0];
  const metadata = await fetch(protectedResourceMetadataUrl(resource), { signal: AbortSignal.timeout(5000) });
  assert.equal(metadata.status, 200);
  const document = await metadata.json();
  assert.equal(document.resource, resource);
  assert.deepEqual(document.authorization_servers, [issuer]);
  const discovery = await fetch(authorizationServerMetadataUrl(issuer), { signal: AbortSignal.timeout(5000) });
  assert.equal(discovery.status, 200);
  assert.equal((await discovery.json()).issuer, issuer);
  const unauthenticated = await fetch(call(undefined, resource), { signal: AbortSignal.timeout(5000) });
  assert.equal(unauthenticated.status, 401);
  const client = new Client({ name: 'golem-live-clerk-test', version: '0.1.0' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(resource), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }));
    const results = await Promise.all([1, 2].map(() => client.callTool({ name: 'get_service_info', arguments: {} })));
    assert.ok(results.every((result) => result.structuredContent?.authentication === 'clerk-oauth'));
  } finally {
    await client.close();
  }
});

test('Clerk discovery issuer mismatch fails closed', async () => {
  const fixture = oauthFixture();
  const oauth = createOAuth(readOAuthConfig({}), {
    fetchFn: async () => Response.json({ ...fixture.discovery, issuer: 'https://wrong.example' }),
  });
  const response = await createWebHandler({ ...readNetlifyConfig({}), oauth })(call(await fixture.sign()));
  assert.equal(response.status, 401);
});

test('opaque token verification is resource-aware and explicitly checks verified audience and status', async () => {
  let fixture;
  const verifications = [];
  const backend = {
    jwks: { getJwks: async () => ({ keys: [fixture.jwk] }) },
    idPOAuthAccessToken: { verify: async (token, options) => {
      verifications.push(options);
      return {
        type: 'oauth_token', clientId: 'client_test', subject: 'user_test', scopes: ['profile'],
        aud: token === 'oat_wrong_audience' ? ['https://other.example/mcp'] : [endpoint],
        expired: false, revoked: token === 'oat_revoked',
        expiration: Math.floor(Date.now() / 1000) + (token === 'oat_expired' ? -10 : 300),
      };
    } },
  };
  fixture = oauthFixture(endpoint, { clerkClient: backend });
  const handler = handlerFor(fixture);
  assert.equal((await handler(call('oat_valid'))).status, 200);
  for (const token of ['oat_wrong_audience', 'oat_expired', 'oat_revoked']) {
    assert.equal((await handler(call(token))).status, 401);
  }
  assert.ok(verifications.every(({ audience }) => audience === endpoint));
  const noSecret = oauthFixture();
  assert.equal((await handlerFor(noSecret)(call('oat_valid'))).status, 401);
});

test('opaque verification rejects a backend credential belonging to a different issuer', async () => {
  const otherKeys = await generateKeyPair('RS256');
  let introspected = false;
  const fixture = oauthFixture(endpoint, { clerkClient: {
    jwks: { getJwks: async () => ({ keys: [await exportJWK(otherKeys.publicKey)] }) },
    idPOAuthAccessToken: { verify: async () => { introspected = true; throw new Error('Should not be called'); } },
  } });
  assert.equal((await handlerFor(fixture)(call('oat_valid'))).status, 401);
  assert.equal(introspected, false);
});

test('OAuth discovery, simulated Clerk sign-in/consent, token exchange, and authenticated MCP calls', async () => {
  // This tests the real SDK OAuth client against a local Clerk protocol fixture.
  // It cannot establish that a real Google/Clerk user has signed in on the live deployment.
  const fixture = oauthFixture();
  const handler = handlerFor(fixture);
  const callback = 'http://localhost:4444/callback';
  let savedTokens;
  let codeVerifier;
  let authorizationUrl;
  let expectedChallenge;
  let grantIssued = false;
  let grantUsed = false;
  const provider = {
    redirectUrl: callback,
    clientMetadata: {
      client_name: 'GOLEM integration test', redirect_uris: [callback],
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
      token_endpoint_auth_method: 'none', scope: 'profile',
    },
    state: () => 'test-oauth-state',
    clientInformation: () => ({ client_id: 'test-client', issuer: fixture.issuer }),
    saveClientInformation: () => {},
    tokens: () => savedTokens,
    saveTokens: (tokens) => { savedTokens = tokens; },
    saveCodeVerifier: (value) => { codeVerifier = value; },
    codeVerifier: () => codeVerifier,
    redirectToAuthorization: (url) => { authorizationUrl = url; },
  };
  const fetchFn = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin === new URL(endpoint).origin) return handler(request);
    if (url.pathname === '/oauth/authorize') {
      assert.equal(url.searchParams.get('resource'), endpoint);
      assert.equal(url.searchParams.get('redirect_uri'), callback);
      assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
      expectedChallenge = url.searchParams.get('code_challenge');
      // Simulate a known user approving the consent screen, not bypassing the server's verifier.
      grantIssued = true;
      const redirect = new URL(callback);
      redirect.searchParams.set('code', 'approved-clerk-test-grant');
      redirect.searchParams.set('state', url.searchParams.get('state'));
      return new Response(null, { status: 302, headers: { Location: redirect.href } });
    }
    if (url.pathname === '/oauth/token') {
      assert.equal(grantIssued, true);
      assert.equal(grantUsed, false);
      const params = new URLSearchParams(await request.text());
      assert.equal(params.get('code'), 'approved-clerk-test-grant');
      assert.equal(params.get('resource'), endpoint);
      assert.equal(createHash('sha256').update(params.get('code_verifier')).digest('base64url'), expectedChallenge);
      grantUsed = true;
      return Response.json({ access_token: await fixture.sign(), token_type: 'Bearer', expires_in: 300, scope: 'profile' });
    }
    return fixture.fetchFn(url.href);
  };
  const options = { serverUrl: endpoint, resourceMetadataUrl: new URL(metadataUrl), fetchFn };
  assert.equal(await auth(provider, options), 'REDIRECT');
  const redirectResponse = await fetchFn(authorizationUrl);
  const redirect = new URL(redirectResponse.headers.get('location'));
  assert.equal(redirect.searchParams.get('state'), provider.state());
  assert.equal(await auth(provider, { ...options, authorizationCode: redirect.searchParams.get('code') }), 'AUTHORIZED');
  const client = new Client({ name: 'authenticated-client', version: '0.1.0' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(endpoint), { authProvider: provider, fetch: fetchFn }));
    await client.listTools();
    const results = await Promise.all(Array.from({ length: 4 }, () => client.callTool({ name: 'get_service_info', arguments: {} })));
    assert.ok(results.every((result) => result.structuredContent.authentication === 'clerk-oauth'));
  } finally {
    await client.close();
  }
});
