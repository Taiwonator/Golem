# GOLEM MCP

MCP tool package for the [GOLEM implementation plan](../../docs/golem-mcp-implementation-plan.md).
Clerk OAuth protects `get_service_info` and `create_content_pr`. The PR tool can
propose new blogs and field reports after server GitHub credentials and writer
permissions are configured. See [PR setup](PRS.md) and [OAuth setup](OAUTH.md).
S3 browsing, inspection, and attachment uploads are available after S3 settings
and permitted Clerk users are configured; see [S3 setup](S3.md). Content updates,
merges, and deployment tools are not implemented.

Learning guide: [Understand and build the GOLEM MCP](../../docs/mcp-course.md),
an eight-lesson course following this service's actual code.

## Deploy with the existing site

The production target is `https://golemoutreach.org/mcp`, hosted by the site's
existing Netlify deployment. No separate service host or domain is needed.

- `netlify/functions/mcp.mjs` serves `/mcp` and public discovery at
  `/.well-known/oauth-protected-resource/mcp`.
- `src/netlify.js` adapts Web Requests/Responses to a fresh stateless MCP server for
  each invocation. JSON responses are consumed before transport cleanup.
- The root `package.json` and `yarn.lock` install the SDK and schema dependency for
  Netlify. No nested install or separate `npm start` is needed on Netlify.
- `netlify.toml` sets the functions directory and keeps SDK dependencies external
  to the MCP function's esbuild bundle so Netlify packages their runtime modules.
- The existing `/api/*` routing remains separate from `/mcp`.

Deploy through the site's normal Netlify workflow. This change does not publish
anything itself. Register a preview as a separate exact resource before testing
authentication there. The smoke command requires `GOLEM_MCP_ACCESS_TOKEN` from a
Clerk OAuth grant for the exact endpoint (see [OAuth instructions](OAUTH.md)):

```sh
yarn mcp:smoke https://golemoutreach.org/mcp
```

Visiting `/mcp` in a browser sends GET and should return 405. A successful MCP
connection uses POST; there is no HTML page or long-lived SSE session here.

## Test from the repository root

```sh
yarn install --frozen-lockfile
yarn test:mcp
```

The tests cover the real Netlify entry, protocol exchanges through the Web handler,
multiple clients/invocations, invalid inputs, method restrictions, and host/origin
validation, as well as the optional standalone development server.

## Run the optional local standalone server

Use Node.js 22 or newer. From `services/golem-mcp`:

```sh
npm ci
MCP_RESOURCE_URL=http://127.0.0.1:3333/mcp npm start
```

This development server is not the Netlify entry. Its default endpoint is `http://127.0.0.1:3333/mcp`. Health checks use `/health`.
It uses the official MCP SDK with stateless Streamable HTTP and JSON responses.
GET and DELETE on `/mcp` return 405; no legacy SSE endpoint is provided.

For local authenticated smoke checks, register that exact local resource in Clerk
and export a valid OAuth access token for it. In another terminal, from the same folder:

```sh
npm run smoke
npm test
npm run check
```

The smoke command uses the SDK client to initialise, discover the tool, and call
it. Test another endpoint with `npm run smoke -- https://your-host.example/mcp`.

## Configuration

See [.env.example](.env.example). The service reads exported environment variables;
it does not load a `.env` automatically. Configure secrets through the hosting
provider, never through the site's public variables. Issuer/resource configuration
and optional opaque-token credentials are documented in [OAUTH.md](OAUTH.md).

- `PORT`: standalone development listener port, default `3333`; unused by the function.
- `GOLEM_MCP_HOST`: standalone bind address, default `127.0.0.1`; unused by the function.
- `GOLEM_MCP_ALLOWED_HOSTS`: comma-separated bare hostnames required for a
  non-loopback standalone listener. On Netlify, this adds allowed hosts; defaults
  include `golemoutreach.org`, `www.golemoutreach.org`, local development names,
  and hostnames from Netlify's `URL`, `DEPLOY_URL`, and `DEPLOY_PRIME_URL`.
  Host validation is not authentication.
- `GOLEM_MCP_ALLOWED_ORIGINS`: optional comma-separated exact HTTP(S) origins.
  Browser-origin requests are rejected unless listed. Ordinary server-to-server
  MCP requests without an Origin header are supported. No wildcard CORS is enabled.

## Connect ChatGPT

The local smoke test does not prove a ChatGPT account can connect. That requires
a reachable HTTPS endpoint or a supported MCP tunnel and testing from the actual
accounts. Localhost alone is not reachable by a remote ChatGPT connection.

After deploying the OAuth change, use `https://golemoutreach.org/mcp` and select
**OAuth**, then refresh discovery. Clerk's sign-in/consent page should open.
Follow [OAUTH.md](OAUTH.md) for the exact discovery URLs, Clerk settings, and
verification steps. Local protocol tests use a simulated Clerk login and do not
prove the live account connection works. Do not select No authentication for this
version. Host allowlists and OAuth resource registration are separate settings.

Official guides: [ChatGPT connection](https://developers.openai.com/plugins/deploy/connect-chatgpt),
[MCP SDK](https://ts.sdk.modelcontextprotocol.io/),
[Netlify MCP deployment](https://www.netlify.com/knowledge-base/how-to-build-and-deploy-an-mcp-server-on-netlify/).

## Next milestone

Configure [GitHub credentials and permitted Clerk writers](PRS.md), deploy, refresh
the ChatGPT tool list, and verify a real content PR. Configure [S3 access](S3.md)
for image browsing, previews, and uploads. A created PR still needs owner review
and merge.
