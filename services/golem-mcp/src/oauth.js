import { createClerkClient } from '@clerk/backend';
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';

export const defaultResource = 'https://golemoutreach.org/mcp';
export const defaultIssuer = 'https://uncommon-kitten-7944.clerk.accounts.dev';
const splitList = (value = '') => value.split(',').map((part) => part.trim()).filter(Boolean);

function validateUrl(value, { issuer = false } = {}) {
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const canonical = url.href === value || (issuer && value === url.origin);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
    || url.username || url.password || url.search || url.hash || !canonical) {
    throw new Error('OAuth configuration requires canonical HTTPS URLs (HTTP only for loopback).');
  }
  return url;
}

export function protectedResourceMetadataUrl(resource) {
  const url = validateUrl(resource);
  return `${url.origin}/.well-known/oauth-protected-resource${url.pathname === '/' ? '' : url.pathname}`;
}

export function authorizationServerMetadataUrl(issuer) {
  const url = validateUrl(issuer, { issuer: true });
  return `${url.origin}/.well-known/oauth-authorization-server${url.pathname === '/' ? '' : url.pathname}`;
}

export function readOAuthConfig(env = process.env) {
  return {
    issuer: env.CLERK_ISSUER_URL || defaultIssuer,
    resources: [env.MCP_RESOURCE_URL || defaultResource, ...splitList(env.MCP_ADDITIONAL_RESOURCE_URLS)],
    secretKey: env.CLERK_SECRET_KEY,
  };
}

export function createOAuth({ issuer, resources, secretKey }, { fetchFn = fetch, clerkClient } = {}) {
  const discoveryUrl = authorizationServerMetadataUrl(issuer);
  const metadata = new Map(resources.map((resource) => [protectedResourceMetadataUrl(resource), {
    resource,
    authorization_servers: [issuer],
    scopes_supported: ['profile'],
    bearer_methods_supported: ['header'],
  }]));
  const registeredResources = new Set(resources);
  let discovery;
  let discoveryUntil = 0;
  let remoteKeys;
  let remoteKeysUrl;
  let backendClient = clerkClient;

  async function getJson(url) {
    const response = await fetchFn(url, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error('OAuth discovery unavailable.');
    return response.json();
  }

  async function discover() {
    if (!discovery || Date.now() >= discoveryUntil) {
      discoveryUntil = Date.now() + 300_000;
      discovery = getJson(discoveryUrl).then((document) => {
        if (document.issuer !== issuer) throw new Error('Unexpected OAuth issuer.');
        const jwks = new URL(document.jwks_uri);
        // Key discovery is pinned to the configured Clerk origin, never token input.
        if (jwks.origin !== new URL(issuer).origin || jwks.protocol !== 'https:') {
          throw new Error('Unexpected key endpoint.');
        }
        return document;
      }).catch((error) => { discovery = undefined; throw error; });
    }
    return discovery;
  }

  async function verify(token, resource) {
    if (token.split('.').length === 3) {
      const document = await discover();
      if (!remoteKeys || remoteKeysUrl !== document.jwks_uri) {
        remoteKeysUrl = document.jwks_uri;
        remoteKeys = createRemoteJWKSet(new URL(remoteKeysUrl), { [customFetch]: fetchFn, timeoutDuration: 5000 });
      }
      const { payload } = await jwtVerify(token, remoteKeys, {
        algorithms: ['RS256'], typ: 'at+jwt', issuer, audience: resource,
        requiredClaims: ['iss', 'sub', 'aud', 'exp'], clockTolerance: 0,
      });
      if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('Missing OAuth subject.');
      const scopes = Array.isArray(payload.scp) ? payload.scp : (payload.scope || '').split(' ').filter(Boolean);
      if (!scopes.every((scope) => typeof scope === 'string')) throw new Error('Invalid OAuth scopes.');
      return {
        token, clientId: payload.client_id || 'clerk-oauth',
        scopes,
        expiresAt: payload.exp, extra: { userId: payload.sub, issuer, resource },
      };
    }

    // Opaque tokens cannot be decoded. Use Clerk's audience-aware verification API.
    if (!token.startsWith('oat_') || (!secretKey && !backendClient)) throw new Error('Invalid OAuth token.');
    backendClient ||= createClerkClient({ secretKey });
    const document = await discover();
    const [issuerKeys, instanceKeys] = await Promise.all([
      getJson(document.jwks_uri), backendClient.jwks.getJwks(),
    ]);
    // Bind the backend credential's instance to the configured issuer. An opaque
    // token has no issuer claim; matching the instance's public keys prevents a
    // mistakenly configured secret from accepting another Clerk instance's tokens.
    if (!issuerKeys.keys.some((key) => key.kty === 'RSA' && typeof key.n === 'string' && key.n
      && typeof key.e === 'string' && key.e && instanceKeys.keys.some((other) =>
      other.kty === 'RSA' && key.n === other.n && key.e === other.e))) {
      throw new Error('Clerk credential does not belong to the configured issuer.');
    }
    const verified = await backendClient.idPOAuthAccessToken.verify(token, { audience: resource });
    // The dedicated OAuth verification endpoint establishes the token category;
    // its resource's `type` field is not a substitute for that verification.
    if (verified.revoked !== false || verified.expired !== false
      || !Number.isFinite(verified.expiration) || verified.expiration <= Date.now() / 1000
      || !Array.isArray(verified.aud) || !verified.aud.includes(resource)
      || typeof verified.subject !== 'string' || !verified.subject
      || !Array.isArray(verified.scopes) || !verified.scopes.every((scope) => typeof scope === 'string')) {
      throw new Error('Invalid OAuth token.');
    }
    return {
      token, clientId: verified.clientId, scopes: verified.scopes, expiresAt: verified.expiration,
      extra: { userId: verified.subject, issuer, resource },
    };
  }

  return {
    metadataPaths: [...metadata.keys()].map((url) => new URL(url).pathname),
    metadataResponse(requestUrl) {
      const url = new URL(requestUrl);
      url.search = '';
      const document = metadata.get(url.href);
      return document ? Response.json(document, { headers: { 'Cache-Control': 'no-store' } }) : null;
    },
    async authenticate(requestUrl, headers) {
      const url = new URL(requestUrl);
      url.search = '';
      const resource = url.href;
      if (!registeredResources.has(resource)) {
        return { response: Response.json({ error: 'MCP resource not configured.' }, { status: 404 }) };
      }
      const authorization = headers.get('authorization');
      const match = authorization?.match(/^Bearer ([A-Za-z0-9._~+\/-]+=*)$/i);
      let authInfo;
      if (match && match[1].length <= 16384) {
        try { authInfo = await verify(match[1], resource); } catch { /* Fail closed; never log tokens. */ }
      }
      if (authInfo) return { authInfo };
      const challenge = `Bearer resource_metadata="${protectedResourceMetadataUrl(resource)}"`
        + (authorization ? ', error="invalid_token"' : '');
      return { response: Response.json({
        jsonrpc: '2.0', id: null,
        error: { code: -32001, message: 'A valid Clerk OAuth access token is required.' },
      }, { status: 401, headers: { 'WWW-Authenticate': challenge, 'Cache-Control': 'no-store' } }) };
    },
  };
}
