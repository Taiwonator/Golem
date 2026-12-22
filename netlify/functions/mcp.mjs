import { createWebHandler, readNetlifyConfig } from '../../services/golem-mcp/src/netlify.js';

export default createWebHandler(readNetlifyConfig());

// Netlify serves this function on the site's own domain, without a proxy service.
export const config = { path: ['/mcp', '/.well-known/oauth-protected-resource/mcp'] };
