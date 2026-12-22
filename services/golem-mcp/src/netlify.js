import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createServer } from './server.js';
import { createOAuth, readOAuthConfig } from './oauth.js';
import { createContentPrService } from './content-pr.js';
import { readGitHubConfig } from './github.js';
import { createS3ImageService, readS3Config } from './s3.js';

const splitList = (value = '') => value.split(',').map((part) => part.trim()).filter(Boolean);
const responseHeaders = { 'Cache-Control': 'no-store' };

export function readNetlifyConfig(env = process.env) {
  const allowedHosts = new Set([
    'golemoutreach.org', 'www.golemoutreach.org', 'localhost', '127.0.0.1', '[::1]',
    ...splitList(env.GOLEM_MCP_ALLOWED_HOSTS),
  ]);
  // Netlify supplies these trusted deployment URLs, including deploy previews.
  for (const name of ['URL', 'DEPLOY_URL', 'DEPLOY_PRIME_URL']) {
    if (env[name]) allowedHosts.add(new URL(env[name]).hostname);
  }
  return {
    allowedHosts: [...allowedHosts], allowedOrigins: splitList(env.GOLEM_MCP_ALLOWED_ORIGINS),
    oauth: createOAuth(readOAuthConfig(env)),
    contentPrService: createContentPrService(readGitHubConfig(env)),
    s3Service: createS3ImageService(readS3Config(env)),
  };
}

export function createWebHandler({
  allowedHosts, allowedOrigins = [], oauth = createOAuth(readOAuthConfig()),
  contentPrService = createContentPrService(),
  s3Service = createS3ImageService(),
} = readNetlifyConfig()) {
  for (const origin of allowedOrigins) {
    const url = new URL(origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin) {
      throw new Error('GOLEM_MCP_ALLOWED_ORIGINS must contain exact HTTP(S) origins.');
    }
  }
  return async (request) => {
    const hostname = new URL(request.url).hostname;
    if (!allowedHosts.includes(hostname)) {
      return Response.json({ error: 'Host not allowed.' }, { status: 403, headers: responseHeaders });
    }
    const origin = request.headers.get('origin');
    if (origin && !allowedOrigins.includes(origin)) {
      return Response.json({ error: 'Origin not allowed.' }, { status: 403, headers: responseHeaders });
    }
    const metadata = oauth.metadataResponse(request.url);
    if (metadata) {
      if (request.method === 'GET') return metadata;
      return new Response(null, { status: 405, headers: { Allow: 'GET', ...responseHeaders } });
    }
    // No subscription stream or session deletion in this stateless JSON endpoint.
    if (request.method !== 'POST') {
      return Response.json({ error: 'Use POST for MCP requests.' }, {
        status: 405, headers: { ...responseHeaders, Allow: 'POST' },
      });
    }

    const authentication = await oauth.authenticate(request.url, request.headers);
    if (authentication.response) return authentication.response;

    const server = createServer({ contentPrService, s3Service });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      maxRequestBodySize: 100 * 1024,
    });
    try {
      await server.connect(transport);
      const response = await transport.handleRequest(request, { authInfo: authentication.authInfo });
      // Consume the JSON response before closing: the transport owns its stream.
      // This handler deliberately does not support long-lived SSE responses.
      const body = response.body === null ? null : await response.arrayBuffer();
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', 'no-store');
      return new Response(body, { status: response.status, headers });
    } catch {
      console.error('GOLEM MCP function request failed.');
      return Response.json({
        jsonrpc: '2.0', id: null,
        error: { code: -32603, message: 'Internal server error.' },
      }, { status: 500, headers: responseHeaders });
    } finally {
      await server.close();
    }
  };
}
