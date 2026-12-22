// In-memory GitHub REST fixture: no real repository or credentials are used.
export function githubFixture({ existing = [], prFailure = 0, losePrResponse = false } = {}) {
  const refs = new Map([['master', 'base-commit']]);
  const commits = new Map([['base-commit', { sha: 'base-commit', message: 'Existing master', tree: { sha: 'base-tree' } }]]);
  const trees = new Map();
  const pulls = [];
  const calls = [];
  let failed = false;
  const json = (data, status = 200) => Response.json(data, { status });
  const fetchFn = async (input, options = {}) => {
    const url = new URL(input);
    const method = options.method || 'GET';
    const body = options.body ? JSON.parse(options.body) : undefined;
    if (url.origin !== 'https://api.github.com' || !url.pathname.startsWith('/repos/Taiwonator/Golem/')) {
      throw new Error('Unexpected GitHub target');
    }
    if (options.headers.Authorization !== 'Bearer test-server-secret' || options.redirect !== 'error') {
      throw new Error('Unexpected GitHub authentication/redirect configuration');
    }
    const path = url.pathname.slice('/repos/Taiwonator/Golem'.length);
    calls.push({ method, path, body });
    if (path === '/pulls' && method === 'GET') {
      const branch = url.searchParams.get('head').slice('Taiwonator:'.length);
      return json(pulls.filter((pull) => pull.head.ref === branch));
    }
    if (path.startsWith('/git/ref/heads/') && method === 'GET') {
      const branch = path.slice('/git/ref/heads/'.length);
      return refs.has(branch) ? json({ object: { sha: refs.get(branch) } }) : json({}, 404);
    }
    if (path.startsWith('/git/commits/') && method === 'GET') {
      return json(commits.get(path.slice('/git/commits/'.length)));
    }
    if (path.startsWith('/contents/') && method === 'GET') {
      const directory = path.slice('/contents/'.length);
      if (directory.startsWith('content/authors/')) {
        return directory.endsWith('/existing-author.json') ? json({ type: 'file' }) : json({}, 404);
      }
      return json(existing.map((file, index) => ({
        name: file.name, path: `${directory}/${file.name}`, sha: `existing-${index}`, type: 'file',
      })));
    }
    if (path.startsWith('/git/blobs/') && method === 'GET') {
      const index = Number(path.slice('/git/blobs/existing-'.length));
      const content = existing[index].content;
      return json({ content: Buffer.from(content).toString('base64'), size: Buffer.byteLength(content), encoding: 'base64' });
    }
    if (path === '/git/trees' && method === 'POST') {
      const sha = `tree-${trees.size + 1}`;
      trees.set(sha, body);
      return json({ sha }, 201);
    }
    if (path === '/git/commits' && method === 'POST') {
      const sha = `commit-${commits.size}`;
      commits.set(sha, { ...body, sha, tree: { sha: body.tree } });
      return json({ sha }, 201);
    }
    if (path === '/git/refs' && method === 'POST') {
      const branch = body.ref.slice('refs/heads/'.length);
      if (refs.has(branch)) return json({}, 422);
      refs.set(branch, body.sha);
      return json({ object: { sha: body.sha } }, 201);
    }
    if (path === '/pulls' && method === 'POST') {
      if (prFailure && !failed) { failed = true; return json({ message: 'Sensitive upstream detail' }, prFailure); }
      if (pulls.some((pull) => pull.head.ref === body.head)) return json({}, 422);
      const pull = {
        ...body, head: { ref: body.head, sha: refs.get(body.head) },
        number: pulls.length + 1, html_url: `https://github.com/Taiwonator/Golem/pull/${pulls.length + 1}`,
        state: 'open', merged_at: null,
      };
      pulls.push(pull);
      if (losePrResponse && !failed) { failed = true; throw new Error('Connection lost after PR creation'); }
      return json(pull, 201);
    }
    throw new Error(`Unexpected fixture operation ${method} ${path}`);
  };
  return { fetchFn, refs, commits, trees, pulls, calls };
}
