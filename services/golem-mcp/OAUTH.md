# Clerk OAuth for GOLEM MCP

The existing tool and stateless MCP SDK v1 transport are preserved. Clerk is the
OAuth authorization server; GOLEM is the protected resource server. The site's
existing Tina authentication is unchanged. No Clerk app or users are provisioned
by this code.

## Registered values

| Setting | Value |
| --- | --- |
| Resource / required token audience | `https://golemoutreach.org/mcp` |
| Authorization server / required issuer | `https://uncommon-kitten-7944.clerk.accounts.dev` |
| Public resource metadata | `https://golemoutreach.org/.well-known/oauth-protected-resource/mcp` |
| Clerk discovery | `https://uncommon-kitten-7944.clerk.accounts.dev/.well-known/oauth-authorization-server` |

Resource metadata is public. Its `resource` is the exact URI above and its
`authorization_servers` lists the Clerk issuer. ChatGPT discovers sign-in and
token endpoints from Clerk, not from invented endpoints on the GOLEM domain.

## Netlify environment

These non-secret values are the defaults and can be set explicitly in Netlify:

```text
MCP_RESOURCE_URL=https://golemoutreach.org/mcp
CLERK_ISSUER_URL=https://uncommon-kitten-7944.clerk.accounts.dev
```

JWT OAuth access tokens require no Clerk secret in the function: they are verified
using the configured issuer's published keys. Opaque tokens additionally require
`CLERK_SECRET_KEY` from the same Clerk instance, in Netlify's server-side function
environment. Never use a public/`NEXT_PUBLIC_` variable for this secret. Existing
environment files are not read or rewritten by the setup.

The supplied issuer is a Clerk development instance. Use it for this integration
test; changing to a production instance later requires updating the issuer and any
opaque-verification key together and reconnecting clients.

## What is checked

- Only an Authorization Bearer header is accepted; session cookies are not used.
- JWT access tokens are signature-verified with JOSE using the configured Clerk
  discovery document and JWKS. The issuer, required expiry, exact audience, and
  OAuth `at+jwt` token type are enforced before any claims are trusted.
- Session tokens and OIDC ID tokens have a different type and are rejected even
  if signed by the same instance key. There is no decode-only authentication.
- Opaque `oat_` tokens use Clerk Backend SDK 3.41's resource-aware verification API
  with the exact audience. The returned audience, expiry, revocation status, and
  OAuth token type are checked explicitly as well. The backend credential's public
  keys must match the configured issuer's keys so a different Clerk instance is
  not accepted accidentally. Without the server secret, opaque tokens fail closed.
- Missing and invalid credentials return 401 with a `WWW-Authenticate: Bearer`
  challenge linking to the resource's derived metadata URL. Invalid tokens include
  `error="invalid_token"`. Tokens and credentials are not logged or returned.
- Existing host/origin checks and method/body restrictions remain. Each protected
  request creates a fresh server and transport, and verified auth context is passed
  to the SDK. Only public discovery/key data is cached, never user authentication.

Clerk controls the sign-in/consent UI and configured account restrictions. Application permissions remain separate from authentication. The content PR tool
adds a server-side Clerk user-ID writer list; see [PR permissions](PRS.md). Read-only
service information remains available to authenticated callers.

## Exact URI behaviour

Do not interchange `https://golemoutreach.org/mcp`, the www alias, a preview URL,
or a trailing-slash URL. A token must name the specific configured resource being
called. Merely allowing a hostname does not register it as an OAuth resource.

Use `MCP_ADDITIONAL_RESOURCE_URLS` only for additional separately registered exact
URIs. Metadata is derived for each URI by inserting
`/.well-known/oauth-protected-resource` before its path. Netlify currently routes
`/mcp` and its matching metadata path. Other resource paths require adding their
function routes too. For standalone development set `MCP_RESOURCE_URL` to the
exact local endpoint and register that resource in Clerk.

## Clerk dashboard and ChatGPT

1. In the chosen Clerk instance, confirm Agents → MCP servers contains the exact
   resource above. Ensure **Include Audience** is enabled in OAuth settings.
2. Keep **Require PKCE** enabled. The supplied issuer's public discovery advertises
   CIMD; ChatGPT can use that client-registration method. DCR is not needed merely
   to make this integration work.
3. Deploy this change through the existing Netlify project.
4. Open the public resource metadata URL and verify its values.
5. Refresh/recreate the GOLEM connection in ChatGPT and select **OAuth**. Discovery
   should fill in Clerk's endpoints. Use CIMD if offered; manually registered
   clients remain possible with their registered callback and settings.
6. Complete Clerk's sign-in and consent screen. Request `profile` if default scopes
   need specifying. Do not paste a Clerk backend secret into ChatGPT's client-secret
   field; an OAuth client secret and a Clerk backend key are different credentials.
7. Ask ChatGPT to call `get_service_info`. It should report
   `authentication: "clerk-oauth"` and GitHub/S3 disconnected.

## Tests and their limits

```sh
yarn test:mcp
```

Tests use real JWT signatures and the actual MCP SDK client. They cover public
discovery, issuer/key discovery, missing/expired/wrong-audience/wrong-issuer tokens,
missing claims, session and ID token rejection, forged signatures, opaque-token
checks, exact resource aliases, concurrent calls, and transport cleanup. A local
Clerk protocol fixture exercises discovery → simulated sign-in/consent → PKCE code
exchange → repeated authenticated calls. No test creates a Clerk user or signs in
to a live Google account.

The live acceptance test is steps 3–7 above, performed after deployment with an
approved Clerk user. It is pending until someone actually completes that login.
For a scripted live check after obtaining a real OAuth access token for the exact
resource, export it privately as `GOLEM_MCP_ACCESS_TOKEN`, then run:

```sh
yarn mcp:smoke https://golemoutreach.org/mcp
```

With that same privately supplied token, enable the opt-in live integration test:

```sh
GOLEM_MCP_LIVE_TEST=1 yarn test:mcp
```

The default test run skips this live test; a skipped test is not evidence that live
Clerk sign-in or the deployed OAuth connection has succeeded.

References: [Clerk MCP guide](https://clerk.com/docs/expressjs/guides/ai/mcp/build-mcp-server),
[Clerk OAuth verification](https://clerk.com/docs/guides/configure/auth-strategies/oauth/verify-oauth-tokens),
[OpenAI MCP authentication](https://developers.openai.com/plugins/build/auth).
