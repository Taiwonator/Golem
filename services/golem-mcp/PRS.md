# Create content PRs from ChatGPT

The authenticated `create_content_pr` tool adds a **new** blog article or field
report to `Taiwonator/Golem`, targeting `master`. It creates a branch and a draft
PR by default. It cannot edit existing content, alter code, merge, delete files,
upload images, or deploy the site.

## One-time GitHub setup

For this first integration, use a fine-grained personal access token from the
repository owner's GitHub account:

1. Open GitHub Settings → Developer settings → Personal access tokens →
   Fine-grained tokens → Generate new token.
2. Select the resource owner and **Only select repositories → Golem**.
3. Set repository permissions **Contents: Read and write** and
   **Pull requests: Read and write**. Metadata read access is included by GitHub.
   Choose an expiration appropriate for the deployment and renew it before expiry.
4. Put the token in Netlify's server-side function environment as
   `GOLEM_GITHUB_TOKEN`. Never put it in chat, code, or a `NEXT_PUBLIC_` variable.
5. Add `GOLEM_PR_ALLOWED_USER_IDS` containing your and your father's Clerk user
   IDs, comma separated. Find them in Clerk's Users page or by calling
   `get_service_info` while signed in: it returns `currentUserId`.
6. Deploy/redeploy the Netlify site with those variables available to Functions.

The father needs neither a GitHub account nor the token. The MCP uses the server
credential on his behalf and checks his verified Clerk user ID on every write.
Without a configured writer list, no signed-in user can create PRs. The model
cannot supply or override the acting user ID, repository, or base branch.

The app-level writer check and path restrictions are enforced by our code. A
GitHub Contents-write credential itself is broader than individual content paths.
An installed GitHub App with automatic installation-token renewal is a later
alternative to this initial personal-token setup; this version does not renew
expiring installation tokens automatically.

Official references: [fine-grained tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens),
[PR API permissions](https://docs.github.com/en/rest/pulls/pulls#create-a-pull-request).

## Connect and use

Refresh the GOLEM tool list in ChatGPT after deploying. The list should contain
`get_service_info` and `create_content_pr`. Sign in using the existing Clerk OAuth
connection, then ask `get_service_info` for your permission status.

`githubConfigured` means a credential is present, not that GitHub accepted it.
`githubConnectionStatus` explicitly reports that remote access has not been checked.
The legacy `githubConnected` flag is null when configured (unverified), and false
when no credential is present. `canCreateContentPr` means the credential and local
writer configuration are present for the current caller; GitHub may still reject
an expired credential or insufficient repository permissions.

An example request to ChatGPT:

> Create a draft PR for a new blog article titled “Our December Update”, with slug
> `our-december-update`, publication date 22 December 2026 at noon UTC, and snippet
> “News from the GOLEM team.” Use the article text I supplied and this existing S3
> image URL as the hero image. Show me the PR link when ready.

The agent prepares these structured fields (example values, not a request already
executed):

```json
{
  "requestId": "december-update-001",
  "type": "blog",
  "title": "Our December Update",
  "slug": "our-december-update",
  "body": "## Our work\n\nThe owner-supplied article text goes here.",
  "snippet": "News from the GOLEM team.",
  "publishedDate": "2026-12-22T12:00:00.000Z",
  "imageUrl": "https://golem-uploads-bucket.s3.eu-west-2.amazonaws.com/images/existing-image.jpg",
  "draftPr": true
}
```

For a field report, use `type: "field-report"` and omit `snippet`, `featured`, and
`author`. The selected image is its **thumbnail**, stored in the existing
`heroImage` frontmatter field. An author, if provided for a blog, must reference an
existing `content/authors/<name>.json`. The PR tool validates the stable bucket URL and `gallery/` or legacy `images/` prefix. Use the
[S3 tools](S3.md) to browse and inspect an existing object or upload an attachment
first; the PR tool itself does not independently fetch the image.

The result returns the PR URL/number, branch, file path, commit SHA, request ID,
and whether it reused a previous request. This is a reviewable proposal, not a
publication confirmation.

## Review and publication

The Markdown in the PR is marked `status: published` so merging the approved
proposal can publish it through the normal site deployment. The PR itself is a
draft by default. Review the content and chosen image, mark the PR ready, and merge
in GitHub. The MCP exposes no merge tool.

If the repository's GitHub plan does not support draft PRs, explicitly request
`draftPr: false`. The tool does not silently fall back to a ready PR.

Creation does not make the new article live. PR preview access follows the
repository/hosting settings; do not assume previews or the repository are private.
Existing site handling of draft detail pages is a separate issue; this tool avoids
merging an unpublished content draft by proposing publication-ready content.

## Retries and limitations

- Keep `requestId` and all content fields unchanged after a timeout. A durable,
  actor-specific branch and commit fingerprint let a fresh function invocation
  find/resume the same operation. No in-memory session or idempotency database is
  required for this workflow.
- The server creates Git trees/commits before atomically creating the request
  branch. It never advances an existing ref or writes directly to `master`.
- Concurrent retries converge on one branch and PR. A changed payload using the
  same ID, or a manually edited request branch, produces a conflict instead.
- Closed or merged PRs are returned as existing results, even if their branch was
  deleted. Deployment is not checked; a merged PR is reported as deployment-unverified.
- New filenames and existing slug aliases are checked against a fixed base commit.
  No existing file is overwritten. Separate new requests can still propose the
  same slug concurrently; GitHub review/merge checks must resolve such proposals.
- This first version validates at most 200 Markdown entries in a collection, and
  refuses truncated directory results. Larger collections need another lookup strategy.
- GitHub may retain unreferenced Git objects if concurrent attempts or a failure
  occur before branch creation. There are no automatic ref/file deletion actions.

## Verification

```sh
yarn test:mcp
```

Tests cover authenticated tool calls, write permissions, Tina-compatible output,
slug/author checks, path and repository restrictions, unchanged `master`, request
conflicts, concurrent retries, lost responses, and recovery after partial failures.
GitHub is a local REST fixture; no test opens or merges a real PR.

After server credentials and writer IDs are configured and the change is deployed,
create one owner-reviewed test article PR using a real existing image. Inspect the
diff and link in GitHub before merging. That live check is pending external setup.
