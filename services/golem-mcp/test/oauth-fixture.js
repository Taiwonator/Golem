import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { createOAuth, defaultIssuer, defaultResource, authorizationServerMetadataUrl } from '../src/oauth.js';

const keys = await generateKeyPair('RS256');
const jwk = { ...await exportJWK(keys.publicKey), kid: 'clerk-test-key', alg: 'RS256', use: 'sig' };

// Local protocol fixture, not a live Clerk login. Real signature validation is used.
export function oauthFixture(resource = defaultResource, { clerkClient, resources = [resource] } = {}) {
  const issuer = defaultIssuer;
  const discovery = {
    issuer, jwks_uri: `${issuer}/.well-known/jwks.json`,
    authorization_endpoint: `${issuer}/oauth/authorize`, token_endpoint: `${issuer}/oauth/token`,
    response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'], code_challenge_methods_supported: ['S256'],
    scopes_supported: ['profile'],
  };
  const requests = [];
  const fetchFn = async (input) => {
    const url = String(input);
    requests.push(url);
    if (url === authorizationServerMetadataUrl(issuer)) return Response.json(discovery);
    if (url === discovery.jwks_uri) return Response.json({ keys: [jwk] });
    throw new Error(`Unexpected fixture request: ${url}`);
  };
  return {
    issuer, resource, discovery, jwk, requests, fetchFn,
    oauth: createOAuth({ issuer, resources }, { fetchFn, clerkClient }),
    sign: (claims = {}, header = {}, signingKey = keys.privateKey) => new SignJWT({
      iss: issuer, sub: 'user_test', aud: resource,
      exp: Math.floor(Date.now() / 1000) + 300, iat: Math.floor(Date.now() / 1000),
      client_id: 'test-client', scope: 'profile', ...claims,
    }).setProtectedHeader({ alg: 'RS256', typ: 'at+jwt', kid: jwk.kid, ...header }).sign(signingKey),
  };
}
