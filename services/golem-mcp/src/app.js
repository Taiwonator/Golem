import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createServer, serviceInfo } from './server.js';
import { createOAuth, readOAuthConfig } from './oauth.js';
import { createContentPrService } from './content-pr.js';
import { readGitHubConfig } from './github.js';
import { createS3ImageService, readS3Config } from './s3.js';

const loopbackHosts = new Set(['127.0.0.1', 'localhost', '::1']);
const splitList = (value = '') => value.split(',').map((part) => part.trim()).filter(Boolean);

export function readConfig(env = process.env) {
  const port = Number(env.PORT ?? 3333);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }

  return {
    port,
    host: env.GOLEM_MCP_HOST || '127.0.0.1',
    allowedHosts: splitList(env.GOLEM_MCP_ALLOWED_HOSTS),
    allowedOrigins: splitList(env.GOLEM_MCP_ALLOWED_ORIGINS),
    oauth: createOAuth(readOAuthConfig(env)),
    contentPrService: createContentPrService(readGitHubConfig(env)),
    s3Service: createS3ImageService(readS3Config(env)),
  };
}

export function createApp({
  host = '127.0.0.1', allowedHosts = [], allowedOrigins = [], oauth = createOAuth(readOAuthConfig()),
  contentPrService = createContentPrService(),
  s3Service = createS3ImageService(),
} = {}) {
  if (!loopbackHosts.has(host) && allowedHosts.length === 0) {
    throw new Error('Non-loopback binding requires GOLEM_MCP_ALLOWED_HOSTS.');
  }
  for (const origin of allowedOrigins) {
    const url = new URL(origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin) {
      throw new Error('GOLEM_MCP_ALLOWED_ORIGINS must contain exact HTTP(S) origins.');
    }
  }

  const app = createMcpExpressApp({
    host,
    ...(allowedHosts.length > 0 ? { allowedHosts } : {}),
  });
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use((req, res, next) => {
    // Origin validation is separate from Host validation. Non-browser MCP clients
    // normally omit Origin; browser-origin requests must be explicitly allowed.
    if (req.headers.origin && !allowedOrigins.includes(req.headers.origin)) {
      res.status(403).json({ error: 'Origin not allowed.' });
      return;
    }
    next();
  });

  app.get('/health', (_req, res) => res.json({ status: 'ok', service: serviceInfo.name }));

  for (const path of oauth.metadataPaths) {
    app.get(path, (req, res) => {
      const requestUrl = new URL(req.originalUrl, `${req.protocol}://${req.headers.host}`);
      const metadata = oauth.metadataResponse(requestUrl);
      if (!metadata) return res.status(404).json({ error: 'MCP resource not configured.' });
      return metadata.json().then((body) => res.json(body));
    });
  }

  app.post('/mcp', async (req, res) => {
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
    }
    const authentication = await oauth.authenticate(
      new URL(req.originalUrl, `${req.protocol}://${req.headers.host}`), headers,
    );
    if (authentication.response) {
      const response = authentication.response;
      response.headers.forEach((value, name) => res.set(name, value));
      res.status(response.status).send(await response.text());
      return;
    }
    // The Node transport forwards req.auth to MCP request handlers.
    req.auth = authentication.authInfo;
    const server = createServer({ contentPrService, s3Service });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    let cleanupStarted = false;
    const cleanup = async () => {
      if (cleanupStarted) return;
      cleanupStarted = true;
      // Closing the server also closes its connected transport.
      await server.close();
    };
    res.once('close', () => { void cleanup().catch(() => {}); });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      console.error('GOLEM MCP request failed.');
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32603, message: 'Internal server error.' },
        });
      } else if (!res.writableEnded) {
        res.end();
      }
      await cleanup();
    }
  });

  // Stateless JSON transport has no subscription stream or session to delete.
  app.all('/mcp', (_req, res) => {
    res.set('Allow', 'POST').status(405).json({ error: 'Use POST for MCP requests.' });
  });
  app.use((_req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use((error, _req, res, _next) => {
    const status = error.type === 'entity.too.large' ? 413
      : error.type === 'entity.parse.failed' ? 400
        : error.status === 415 ? 415 : 500;
    res.status(status).json({ error: status === 500 ? 'Internal server error.' : 'Invalid request body.' });
  });

  return app;
}
