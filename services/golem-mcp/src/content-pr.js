import { createHash } from 'node:crypto';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod/v4';
import { baseBranch, repository, ContentPrError, createGitHubClient, readGitHubConfig } from './github.js';

const imageHost = 'golem-uploads-bucket.s3.eu-west-2.amazonaws.com';
export const contentPrSchema = z.object({
  requestId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{7,63}$/)
    .describe('Unique ID for this action. Generate once and reuse exactly, with unchanged fields, on retries.'),
  type: z.enum(['blog', 'field-report']),
  title: z.string().trim().min(1).max(200).regex(/^[^\r\n]+$/),
  slug: z.string().max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  body: z.string().trim().min(1).max(40_000).describe('Article/report body as Markdown, without YAML frontmatter or executable content.'),
  publishedDate: z.string().datetime({ offset: true }).describe('Owner-reviewed publication date as ISO 8601 datetime.'),
  imageUrl: z.string().url().max(2048).refine((value) => {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === imageHost && !url.port
      && !url.username && !url.password && !url.search && !url.hash
      && url.pathname.startsWith('/images/') && url.pathname.length > '/images/'.length;
  }, 'Select a stable HTTPS image URL under the existing GOLEM S3 bucket images/ prefix.')
    .describe('Existing S3 image: blog hero image or field report thumbnail. No upload is performed.'),
  snippet: z.string().trim().min(1).max(1000).optional().describe('Required for blogs; plain-text summary.'),
  featured: z.boolean().optional(),
  author: z.string().regex(/^content\/authors\/[a-z0-9]+(?:-[a-z0-9]+)*\.json$/).optional(),
  draftPr: z.boolean().default(true).describe('Create a draft PR by default. Nothing is merged or deployed by this tool.'),
}).strict().superRefine((value, context) => {
  if (value.type === 'blog' && !value.snippet) {
    context.addIssue({ code: 'custom', path: ['snippet'], message: 'Blogs require a snippet.' });
  }
  if (value.type === 'field-report' && [value.snippet, value.featured, value.author].some((field) => field !== undefined)) {
    context.addIssue({ code: 'custom', message: 'Author, snippet, and featured apply only to blogs.' });
  }
  if (/^\s*(?:import|export)\s/m.test(value.body) || /<\/?[A-Za-z][^>]*>/.test(value.body)
    || /\]\(\s*(?:javascript|data|vbscript):/i.test(value.body)) {
    context.addIssue({ code: 'custom', path: ['body'], message: 'Use plain Markdown without HTML, MDX imports, or executable links.' });
  }
});

const digest = (value) => createHash('sha256').update(value).digest('hex');
const quote = (value) => JSON.stringify(value);

export function renderContent(input) {
  const fields = [
    ['title', input.title], ['slug', input.slug], ['heroImage', new URL(input.imageUrl).href],
    ['publishedDate', input.publishedDate], ['status', 'published'],
  ];
  if (input.type === 'blog') fields.push(
    ['snippet', input.snippet], ['featured', input.featured ?? false],
    ...(input.author ? [['author', input.author]] : []),
  );
  return `---\n${fields.map(([key, value]) => `${key}: ${quote(value)}`).join('\n')}\n---\n\n${input.body}\n`;
}

function existingSlug(blob, path) {
  if (blob.encoding !== 'base64' || blob.size > 200_000) {
    throw new ContentPrError('CONTENT_VALIDATION', `Cannot safely validate existing content: ${path}.`);
  }
  const content = Buffer.from(blob.content, 'base64').toString('utf8');
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  try {
    const fields = match && parseYaml(match[1], { maxAliasCount: 10, uniqueKeys: true, logLevel: 'silent' });
    if (!fields || typeof fields.slug !== 'string') throw new Error('Missing slug');
    return fields.slug;
  } catch {
    throw new ContentPrError('CONTENT_VALIDATION', `Existing content needs review before creating this PR: ${path}.`);
  }
}

async function checkNewContent(api, input, path, baseSha) {
  const directory = input.type === 'blog' ? 'content/posts' : 'content/field-reports';
  const files = await api('GET', `/contents/${directory}?ref=${baseSha}`);
  // The Contents API truncates at 1000; fail closed instead of claiming a full scan.
  if (!Array.isArray(files) || files.length >= 1000 || files.filter((file) => file.name.endsWith('.md')).length > 200) {
    throw new ContentPrError('CONTENT_VALIDATION', 'Collection exceeds this tool\'s validation limit; no files were written.');
  }
  if (files.some((file) => file.path === path)) {
    throw new ContentPrError('CONTENT_EXISTS', 'That filename already exists. This tool creates new content only; choose another slug.');
  }
  const markdown = files.filter((file) => file.type === 'file' && file.name.endsWith('.md'));
  // Bounded reads also catch existing slug aliases whose filenames differ.
  for (let offset = 0; offset < markdown.length; offset += 4) {
    const slugs = await Promise.all(markdown.slice(offset, offset + 4).map(async (file) => {
      const blob = await api('GET', `/git/blobs/${encodeURIComponent(file.sha)}`);
      return existingSlug(blob, file.path);
    }));
    if (slugs.includes(input.slug)) throw new ContentPrError('CONTENT_EXISTS', 'That slug already exists in this collection. Choose another slug.');
  }
  if (input.author) {
    const author = await api('GET', `/contents/${input.author}?ref=${baseSha}`, undefined, { allowNotFound: true });
    if (!author || author.type !== 'file') throw new ContentPrError('AUTHOR_NOT_FOUND', 'Select an existing author reference, or omit the author.');
  }
}

export function createContentPrService(config = readGitHubConfig(), options) {
  const api = createGitHubClient(config, options);
  const allowed = new Set(config.allowedUserIds);
  return {
    configured: Boolean(config.token),
    canCreate(userId) { return Boolean(config.token && userId && allowed.has(userId)); },
    async create(rawInput, authInfo) {
      const userId = authInfo?.extra?.userId;
      if (!userId || !allowed.has(userId)) throw new ContentPrError('NOT_AUTHORIZED', 'This Clerk user is not allowed to create PRs. Configure GOLEM_PR_ALLOWED_USER_IDS on the server.');
      if (!config.token) throw new ContentPrError('NOT_CONFIGURED', 'Set GOLEM_GITHUB_TOKEN in Netlify with access to Taiwonator/Golem. Never paste it into chat.');
      const parsed = contentPrSchema.safeParse(rawInput);
      if (!parsed.success) throw new ContentPrError('INVALID_CONTENT', parsed.error.issues.map((issue) => issue.message).join(' '));
      const input = parsed.data;
      const content = renderContent(input);
      const path = `content/${input.type === 'blog' ? 'posts' : 'field-reports'}/${input.slug}.md`;
      const requestKey = digest(`${userId}\0${input.requestId}`).slice(0, 32);
      const fingerprint = digest(JSON.stringify({ input, path, content }));
      const branch = `golem/content/${requestKey}`;
      const marker = `GOLEM-Request: ${requestKey}\nGOLEM-Payload: ${fingerprint}`;
      const refPath = `/git/ref/heads/${branch}`;
      const pullsPath = `/pulls?state=all&head=${encodeURIComponent(`Taiwonator:${branch}`)}&base=${baseBranch}&per_page=100`;
      const validateCommit = async (sha) => {
        const commit = await api('GET', `/git/commits/${encodeURIComponent(sha)}`);
        if (typeof commit.message !== 'string' || !commit.message.trimEnd().endsWith(`\n\n${marker}`)) {
          throw new ContentPrError('REQUEST_CONFLICT', 'This requestId already has different content or the branch was edited. Use a new requestId for a revised proposal.');
        }
      };
      const findPull = async () => {
        const pulls = await api('GET', pullsPath);
        if (!Array.isArray(pulls) || pulls.length > 1) throw new ContentPrError('REQUEST_CONFLICT', 'Multiple PRs use this request branch; review them in GitHub.');
        return pulls[0];
      };
      const result = (pull, reused) => ({
        repository, baseBranch, branch, path, requestId: input.requestId,
        prNumber: pull.number, prUrl: pull.html_url, state: pull.state,
        draftPr: pull.draft, reused,
        publicationStatus: pull.merged_at ? 'merged-deployment-unverified'
          : pull.state === 'closed' ? 'closed-without-publication' : 'awaiting-review-and-deployment',
        commitSha: pull.head.sha,
      });
      const existing = await findPull();
      if (existing) {
        await validateCommit(existing.head.sha);
        return result(existing, true);
      }
      let reference = await api('GET', refPath, undefined, { allowNotFound: true });
      if (reference) {
        await validateCommit(reference.object.sha);
      } else {
        const base = await api('GET', `/git/ref/heads/${baseBranch}`);
        const baseSha = base.object.sha;
        const parent = await api('GET', `/git/commits/${baseSha}`);
        await checkNewContent(api, input, path, baseSha);
        const tree = await api('POST', '/git/trees', {
          base_tree: parent.tree.sha, tree: [{ path, mode: '100644', type: 'blob', content }],
        });
        const commit = await api('POST', '/git/commits', {
          message: `Add ${input.type}: ${input.title}\n\n${marker}`, tree: tree.sha, parents: [baseSha],
        });
        // Publish an already complete immutable branch atomically. Never update master
        // or an existing reference; concurrent calls converge on the same request branch.
        try {
          reference = await api('POST', '/git/refs', { ref: `refs/heads/${branch}`, sha: commit.sha });
        } catch (error) {
          if (error.status !== 422) throw error;
          reference = await api('GET', refPath, undefined, { allowNotFound: true });
          if (!reference) throw error;
          await validateCommit(reference.object.sha);
        }
      }
      let pull;
      try {
        pull = await api('POST', '/pulls', {
          title: `Add ${input.type}: ${input.title}`, head: branch, base: baseBranch, draft: input.draftPr,
          body: `Adds a new ${input.type} at \`${path}\`.\n\n`
            + `Image: ${new URL(input.imageUrl).href}\n\n`
            + 'Content is marked published in this proposed revision. Review it, mark the PR ready if needed, and merge to publish through the site deployment.\n\n'
            + 'Created by the GOLEM MCP. No merge or deployment has been performed.',
        });
      } catch (error) {
        if (error.status !== 422) throw error;
        pull = await findPull();
        if (!pull) throw error;
        await validateCommit(pull.head.sha);
        return result(pull, true);
      }
      return result(pull, false);
    },
  };
}
