export const repository = 'Taiwonator/Golem';
export const baseBranch = 'master';

export class ContentPrError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function readGitHubConfig(env = process.env) {
  return {
    token: env.GOLEM_GITHUB_TOKEN,
    allowedUserIds: (env.GOLEM_PR_ALLOWED_USER_IDS || '').split(',').map((id) => id.trim()).filter(Boolean),
  };
}

export function createGitHubClient({ token }, { fetchFn = fetch } = {}) {
  return async (method, path, body, { allowNotFound = false } = {}) => {
    let response;
    try {
      response = await fetchFn(`https://api.github.com/repos/${repository}${path}`, {
        method, redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: {
          Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'golem-mcp',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new ContentPrError('GITHUB_UNAVAILABLE', 'GitHub could not be reached. Retry with the same requestId and unchanged fields.');
    }
    if (response.status === 404 && allowNotFound) return null;
    if (!response.ok) {
      // Do not expose upstream bodies, which can echo submitted data or credentials.
      const messages = {
        401: 'The server GitHub credential is invalid or expired.',
        403: 'GitHub refused access. Check repository permissions and GitHub rate limits.',
        404: 'The repository, branch, or file was not found. Check repository access.',
        409: 'GitHub reported a conflict. Retry with the same requestId and unchanged fields.',
        422: 'GitHub rejected the change. Check branch/PR state and draft PR availability.',
      };
      const error = new ContentPrError(`GITHUB_${response.status}`, messages[response.status] || 'GitHub could not complete the operation. Retry with the same requestId.');
      error.status = response.status;
      throw error;
    }
    return response.json();
  };
}
