# GOLEM MCP

MCP tool package for the [GOLEM implementation plan](../../docs/golem-mcp-implementation-plan.md).
This first slice exposes one public, read-only `get_service_info` tool. It has no
GitHub access, AWS access, authentication, or publication tools.

Learning guide: [Understand and build the GOLEM MCP](../../docs/mcp-course.md),
an eight-lesson course following this service's actual code.

## Deploy with the existing site

The production target is `https://golemoutreach.org/mcp`, hosted by the site's
existing Netlify deployment. No separate service host or domain is needed.

- `netlify/functions/mcp.mjs` exports the function and assigns `config.path = '/mcp'`.
- `src/netlify.js` adapts Web Requests/Responses to a fresh stateless MCP server for
  each invocation. JSON responses are consumed before transport cleanup.
- The root `package.json` and `yarn.lock` install the SDK and schema dependency for
  Netlify. No nested install or separate `npm start` is needed on Netlify.
- `netlify.toml` sets the functions directory and keeps SDK dependencies external
  to the MCP function's esbuild bundle so Netlify packages their runtime modules.
- The existing `/api/*` routing remains separate from `/mcp`.

Deploy through the site's normal Netlify workflow. This change does not publish
anything itself. On a deploy preview, use its HTTPS URL ending in `/mcp` first.
Then verify production after deploying the reviewed change:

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
npm start
```

This development server is not the Netlify entry. Its default endpoint is `http://127.0.0.1:3333/mcp`. Health checks use `/health`.
It uses the official MCP SDK with stateless Streamable HTTP and JSON responses.
GET and DELETE on `/mcp` return 405; no legacy SSE endpoint is provided.

In another terminal, from the same folder:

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
provider when protected tools are added, never through the site's public variables.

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

Use the site's deployed HTTPS `/mcp` URL. Verify it with the smoke client first;
local tests do not prove that the deployed Netlify routing and account connection
work. The built-in domain allowlist also permits Netlify deploy previews. The
prototype contains public service information only; add approved-user authentication
before enabling repository or S3 capabilities.

In ChatGPT, where account/workspace settings permit it, add a custom MCP server
using its HTTPS `/mcp` URL. This prototype has no authentication; choose no auth
only for this public-information test. Ask it to use `get_service_info`. Verify
the same flow in the father's account before choosing the private sharing method.

Official guides: [ChatGPT connection](https://developers.openai.com/plugins/deploy/connect-chatgpt),
[MCP SDK](https://ts.sdk.modelcontextprotocol.io/),
[Netlify MCP deployment](https://www.netlify.com/knowledge-base/how-to-build-and-deploy-an-mcp-server-on-netlify/).

## Next milestone

Add approved-user authentication before repository or S3 tools. Then configure a
GitHub App for `Taiwonator/Golem`, begin with read-only content access, and add
branch/PR creation in a separate change. No credentials are needed for this slice.
