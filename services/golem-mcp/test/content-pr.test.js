import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse as parseYaml } from 'yaml';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createContentPrService, contentPrSchema, renderContent } from '../src/content-pr.js';
import { createWebHandler, readNetlifyConfig } from '../src/netlify.js';
import { githubFixture } from './github-fixture.js';
import { oauthFixture } from './oauth-fixture.js';

const input = {
  requestId: 'request-12345678', type: 'blog', title: 'A new GOLEM article', slug: 'a-new-golem-article',
  body: '## Our work\n\nA report from the team.', snippet: 'News from the team.',
  publishedDate: '2026-12-22T12:00:00.000Z',
  imageUrl: 'https://golem-uploads-bucket.s3.eu-west-2.amazonaws.com/images/existing image.jpg',
};
const authInfo = { extra: { userId: 'user_test' } };
const config = { token: 'test-server-secret', allowedUserIds: ['user_test'] };
const serviceFor = (github) => createContentPrService(config, { fetchFn: github.fetchFn });
const writes = (github) => github.calls.filter(({ method }) => method !== 'GET');

test('blog PR writes one Tina Markdown file on an isolated branch based on master', async () => {
  const github = githubFixture();
  const result = await serviceFor(github).create(input, authInfo);
  assert.equal(result.path, 'content/posts/a-new-golem-article.md');
  assert.equal(result.prUrl, 'https://github.com/Taiwonator/Golem/pull/1');
  assert.equal(result.draftPr, true);
  assert.equal(result.publicationStatus, 'awaiting-review-and-deployment');
  assert.equal(github.refs.get('master'), 'base-commit');
  assert.match(result.branch, /^golem\/content\/[a-f0-9]{32}$/);
  assert.deepEqual([...github.trees.values()][0], {
    base_tree: 'base-tree', tree: [{ path: result.path, mode: '100644', type: 'blob', content: renderContent(contentPrSchema.parse(input)) }],
  });
  const fields = parseYaml([...github.trees.values()][0].tree[0].content.split('---\n')[1]);
  assert.equal(fields.title, input.title);
  assert.equal(fields.slug, input.slug);
  assert.equal(fields.status, 'published');
  assert.equal(fields.featured, false);
  assert.equal(fields.heroImage, input.imageUrl.replace(' ', '%20'));
  assert.deepEqual(writes(github).map(({ method, path }) => [method, path]), [
    ['POST', '/git/trees'], ['POST', '/git/commits'], ['POST', '/git/refs'], ['POST', '/pulls'],
  ]);
  assert.ok(!JSON.stringify(result).includes(config.token));
});

test('field report uses heroImage storage for the thumbnail without blog-only fields', async () => {
  const github = githubFixture();
  const { snippet, ...report } = input;
  report.type = 'field-report';
  report.imageUrl = 'https://golem-uploads-bucket.s3.eu-west-2.amazonaws.com/gallery/27a8c4a4d25d047d8029557596b1c463';
  const result = await serviceFor(github).create(report, authInfo);
  assert.equal(result.path, 'content/field-reports/a-new-golem-article.md');
  const fields = parseYaml([...github.trees.values()][0].tree[0].content.split('---\n')[1]);
  assert.equal(fields.heroImage, report.imageUrl.replace(' ', '%20'));
  assert.equal(fields.author, undefined);
  assert.equal(fields.featured, undefined);
});

test('ready PRs are explicit and GitHub errors do not expose upstream response bodies', async () => {
  const github = githubFixture();
  const result = await serviceFor(github).create({ ...input, draftPr: false }, authInfo);
  assert.equal(result.draftPr, false);
  const denied = createContentPrService(config, {
    fetchFn: async () => Response.json({ message: 'test-server-secret' }, { status: 403 }),
  });
  await assert.rejects(denied.create(input, authInfo), (error) => {
    assert.equal(error.code, 'GITHUB_403');
    assert.equal(error.message.includes('test-server-secret'), false);
    return true;
  });
});

test('YAML quoting keeps punctuation and frontmatter-like values inside their fields', () => {
  const parsed = contentPrSchema.parse({ ...input, title: 'A title: "quoted" # text', snippet: 'Summary\nstatus: draft' });
  const fields = parseYaml(renderContent(parsed).match(/^---\n([\s\S]*?)\n---\n/)[1]);
  assert.equal(fields.title, parsed.title);
  assert.equal(fields.snippet, parsed.snippet);
  assert.equal(fields.status, 'published');
});

test('unauthorised users, missing credentials, and invalid content make no GitHub requests', async () => {
  const github = githubFixture();
  await assert.rejects(serviceFor(github).create(input, { extra: { userId: 'another_user' } }), { code: 'NOT_AUTHORIZED' });
  await assert.rejects(serviceFor(github).create(input), { code: 'NOT_AUTHORIZED' });
  const notConfigured = createContentPrService({ allowedUserIds: ['user_test'] }, { fetchFn: github.fetchFn });
  await assert.rejects(notConfigured.create(input, authInfo), { code: 'NOT_CONFIGURED' });
  for (const changed of [
    { slug: '../../pages/index' }, { author: '../../secrets.json' }, { snippet: undefined },
    { imageUrl: 'https://untrusted.example/image.jpg' }, { imageUrl: input.imageUrl + '?signature=temporary' },
    { body: '<script>alert(1)</script>' }, { body: '[link](javascript:alert(1))' },
    { repository: 'another/repository' }, { publishedDate: 'not-a-date' },
  ]) {
    await assert.rejects(serviceFor(github).create({ ...input, ...changed }, authInfo), { code: 'INVALID_CONTENT' });
  }
  assert.equal(github.calls.length, 0);
});

test('existing filenames, slug aliases, malformed frontmatter, and missing authors are rejected before writing', async () => {
  for (const existing of [
    [{ name: `${input.slug}.md`, content: 'unused' }],
    [{ name: 'legacy-name.md', content: `---\nslug: ${input.slug}\n---\nExisting report` }],
  ]) {
    const github = githubFixture({ existing });
    await assert.rejects(serviceFor(github).create(input, authInfo), { code: 'CONTENT_EXISTS' });
    assert.equal(writes(github).length, 0);
  }
  const broken = githubFixture({ existing: [{ name: 'broken.md', content: '---\nslug: [\n---\nBroken' }] });
  await assert.rejects(serviceFor(broken).create(input, authInfo), { code: 'CONTENT_VALIDATION' });
  assert.equal(writes(broken).length, 0);
  const github = githubFixture();
  await assert.rejects(serviceFor(github).create({ ...input, author: 'content/authors/missing.json' }, authInfo), { code: 'AUTHOR_NOT_FOUND' });
  assert.equal(writes(github).length, 0);
  const valid = githubFixture({ existing: [{ name: 'other.md', content: '---\nslug: other\n---\nBody' }] });
  await serviceFor(valid).create({ ...input, author: 'content/authors/existing-author.json' }, authInfo);
  assert.equal(valid.pulls.length, 1);
});

test('same requestId reuses the PR across fresh instances; changed content or edited branch conflicts', async () => {
  const github = githubFixture();
  const first = await serviceFor(github).create(input, authInfo);
  const writeCount = writes(github).length;
  const retry = await serviceFor(github).create(input, authInfo);
  assert.equal(retry.prNumber, first.prNumber);
  assert.equal(retry.reused, true);
  assert.equal(writes(github).length, writeCount);
  await assert.rejects(serviceFor(github).create({ ...input, title: 'Revised title' }, authInfo), { code: 'REQUEST_CONFLICT' });
  github.commits.get(first.commitSha).message = 'Edited by a human';
  await assert.rejects(serviceFor(github).create(input, authInfo), { code: 'REQUEST_CONFLICT' });
});

test('concurrent invocations converge on one branch and PR', async () => {
  const github = githubFixture();
  const results = await Promise.all(Array.from({ length: 4 }, () => serviceFor(github).create(input, authInfo)));
  assert.ok(results.every(({ prNumber }) => prNumber === 1));
  assert.equal(github.pulls.length, 1);
  assert.equal(github.refs.size, 2);
  assert.equal(github.refs.get('master'), 'base-commit');
});

test('a lost PR response and a failure after branch creation recover without duplicates', async () => {
  const lost = githubFixture({ losePrResponse: true });
  await assert.rejects(serviceFor(lost).create(input, authInfo), { code: 'GITHUB_UNAVAILABLE' });
  const recovered = await serviceFor(lost).create(input, authInfo);
  assert.equal(recovered.reused, true);
  assert.equal(lost.pulls.length, 1);
  const failed = githubFixture({ prFailure: 503 });
  await assert.rejects(serviceFor(failed).create(input, authInfo), { code: 'GITHUB_503' });
  const treeCount = failed.trees.size;
  await serviceFor(failed).create(input, authInfo);
  assert.equal(failed.trees.size, treeCount);
  assert.equal(failed.pulls.length, 1);
});

test('closed/merged requests are returned rather than recreated, even if the branch was deleted', async () => {
  const github = githubFixture();
  const result = await serviceFor(github).create(input, authInfo);
  github.pulls[0].state = 'closed';
  github.refs.delete(result.branch);
  assert.equal((await serviceFor(github).create(input, authInfo)).publicationStatus, 'closed-without-publication');
  github.pulls[0].merged_at = '2026-12-22T13:00:00Z';
  assert.equal((await serviceFor(github).create(input, authInfo)).publicationStatus, 'merged-deployment-unverified');
  assert.equal(github.pulls.length, 1);
});

test('authenticated MCP client discovers a write tool, creates a PR, and cannot impersonate another user', async () => {
  const github = githubFixture();
  const fixture = oauthFixture();
  const handler = createWebHandler({ ...readNetlifyConfig({}), oauth: fixture.oauth, contentPrService: serviceFor(github) });
  const token = await fixture.sign();
  const client = new Client({ name: 'content-pr-test', version: '0.1.0' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(fixture.resource), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
      fetch: (url, init) => handler(new Request(url, init)),
    }));
    const { tools } = await client.listTools();
    assert.equal(tools.find(({ name }) => name === 'create_content_pr').annotations.readOnlyHint, false);
    const info = await client.callTool({ name: 'get_service_info', arguments: {} });
    assert.equal(info.structuredContent.currentUserId, 'user_test');
    assert.equal(info.structuredContent.canCreateContentPr, true);
    assert.equal(info.structuredContent.githubConnected, null);
    const result = await client.callTool({ name: 'create_content_pr', arguments: input });
    assert.equal(result.isError, undefined);
    assert.equal(result.structuredContent.prNumber, 1);
    const spoofed = await client.callTool({ name: 'create_content_pr', arguments: { ...input, userId: 'another_user' } });
    assert.equal(spoofed.isError, true);
  } finally {
    await client.close();
  }
  const deniedToken = await fixture.sign({ sub: 'another_user' });
  const denied = await handler(new Request(fixture.resource, {
    method: 'POST', headers: { Authorization: `Bearer ${deniedToken}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_content_pr', arguments: input } }),
  }));
  assert.equal((await denied.json()).result.isError, true);
  assert.equal(github.pulls.length, 1);
});
