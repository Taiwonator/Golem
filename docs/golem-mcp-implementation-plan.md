# GOLEM MCP implementation plan

Status: Netlify /mcp and Clerk OAuth verification implemented with automated tests.
The deployed prototype was connected successfully; OAuth changes still require
redeployment and a live Clerk login. New-content PR creation is implemented with
a fine-grained server token and explicit Clerk writer IDs; live GitHub setup and
verification are pending. S3 listing, inspection with previews, and ChatGPT file
attachment uploads are implemented; live bucket and attachment tests await deployment
and permitted-user configuration.

Requirements: [ChatGPT site management specification](agent-content-management-spec.md).

## Repository and deployment

Keep MCP tool code in `services/golem-mcp/`, with its own local development
commands and tests. Deploy through the existing site's Netlify Functions at
`https://golemoutreach.org/mcp`, using `netlify/functions/mcp.mjs` as the entry.
No separate host is required. See the
[run and connection instructions](../services/golem-mcp/README.md).

The site root installs the SDK dependencies for function packaging; the nested
package supports standalone local development. The function imports tool code
from source so a cached local-package copy cannot deploy stale handlers. Do not
run a persistent `app.listen()` process in Netlify Functions. Keep the site
framework unchanged and exclude service sources from the site's TypeScript scan.

Keeping both in one repository makes it easier to update content contracts when
Tina schemas change and to review related site and tool changes together. The
service must still access GitHub remotely rather than assuming its deployed
filesystem is the content source of truth. Read schema changes from the same
revision as the content being edited or explicitly verify contract compatibility.

The site and MCP now share a Netlify deployment. Future GitHub/AWS credentials
must be server-only secrets, never public variables. This is not a separate secret
or deployment boundary; repository changes affecting functions and authentication
need appropriate review.

Extract to another repository later if different people need access, service
releases need independent ownership, or the tools serve several sites. None of
those requirements currently justify the added coordination.

## Milestones

Each milestone should be a small PR or a short series of focused PRs. Finish its
verification before moving to the next. The first usable release ends at milestone
7; conversational merge/deployment actions and general site editing follow later.

### 1. Service skeleton and connection proof

Local service and SDK integration checks complete. Remote ChatGPT verification
remains pending deployment through the existing Netlify site and account setup.

- Create the tool package and a Netlify Function routed to `/mcp`.
- Expose a harmless service-information tool, without repository or AWS access.
- Verify the owner's and father's ChatGPT accounts support the intended private
  connection and sharing setup. Do not promise one-click distribution before this.
- Use a local test client first; any remote prototype must be private or expose
  only non-sensitive information until authentication is in place.

Done when: ChatGPT calls the tool and displays its result.

### 2. Authorise the two users

OAuth discovery and token verification are implemented; see
[Clerk OAuth setup](../services/golem-mcp/OAUTH.md). Clerk account restrictions and
a live approved-user login remain deployment checks.

- Select a managed sign-in provider and implement the MCP-compatible authorisation
  flow. Google sign-in or an email link may identify the user within that flow;
  neither replaces the protocol's authentication requirements by itself.
- Allow only approved owner/father identities. Verify authorisation on each tool.
- Keep credentials in service secrets and support revoking an individual user's
  access. No GitHub or AWS account is required for the father.

Done when: both approved users connect independently; an unapproved user and an
unauthenticated request cannot use protected tools.

### 3. Read the site from GitHub

- Configure a GitHub App installed only on `Taiwonator/Golem`.
- Add read-only tools for listing content and reading the relevant files and
  schema. Keep the app permissions read-only at this milestone.
- Return branch/revision information and paginate results.

Done when: ChatGPT finds and reads an existing blog and field report remotely,
with no changes to GitHub.

### 4. Create a content PR

Implemented for new blogs/reports using a restricted server token; see
[PR setup and limits](../services/golem-mcp/PRS.md). GitHub App installation-token
renewal, existing-content edits, and live PR verification remain follow-up work.

- Add GitHub App permissions for content writes and PR creation.
- Accept structured article/report fields prepared by ChatGPT, validate them,
  and write Tina-compatible Markdown on a new branch based on `master`.
- Open a PR and return its URL. Reject conflicting edits and make retries safe.
- Limit writes to blog/report content paths at this stage. Do not expose a generic
  shell, arbitrary repository writes, or a merge tool.

Done when: ChatGPT creates a draft PR for a sample article using an existing image
URL. Production remains unchanged; the owner reviews and merges in GitHub.

### 5. Browse S3 images

Implemented with paginated listing and validated visual previews. See
[S3 setup and verification](../services/golem-mcp/S3.md).

- Configure read access scoped to the chosen bucket and permitted image prefixes.
- Add paginated listing, metadata, and image preview results.
- Let ChatGPT present candidates and use the chosen stable URL in a content PR.

Done when: the father selects an existing image in chat for a blog hero or field
report thumbnail and the PR contains the correct URL.

### 6. Upload an image from chat

Implemented using ChatGPT file parameters, bounded downloads, image decoding, and
conditional S3 writes. Actual ChatGPT attachment delivery and the live bucket
require post-deployment verification; no live upload has been performed by tests.

- Prove how the selected ChatGPT integration transfers actual attachment bytes to
  the service. Do not assume a chat attachment is a public URL the server can fetch.
- Implement a supported transfer mechanism, potentially a small upload component
  inside ChatGPT if direct tool transfer is unavailable, and report any extra step.
- Add validated uploads with scoped S3 write permissions and unique object keys.
- Restrict upload size/types and prevent arbitrary URL fetching and overwrites.

Done when: an attached image reaches S3, can be previewed, and is referenced in a
PR without exposing credentials or creating duplicates on retries.

### 7. Document-to-PR workflow

- Test representative Word/PDF attachments using native ChatGPT file tools.
- Add tool instructions for title, body, date, snippet, image selection, and review.
- Test legacy Word files, scans, and embedded images; document accessible-file and
  separate-image fallbacks for anything the selected ChatGPT setup cannot handle.
- Address the site's existing draft-route visibility and Tina field report preview
  route before enabling confidential draft previews. Label report images Thumbnail.
- Add meaningful content validation checks to PRs and verify the existing site's
  production build/deployment behaviour after an owner-controlled merge.

Done when: the father attaches a document, reviews the prepared content in chat,
selects an image, and receives a valid PR. He does not retype the article or use
GitHub; the owner merges it. No document import server is required.

### 8. Publication status and optional chat-controlled merges

- Report PR checks, merged revision, deployment outcome, and verified public URL.
- If desired, add a merge tool governed by approved-user roles, explicit merge
  authorisation, required checks, and a matching reviewed revision.
- Provide recovery through a revert PR when necessary.

Done when: the owner can follow publication status in chat and, if enabled, approve
the reviewed merge there. Creating a PR does not grant automatic merge permission.

### 9. Extend to full-site customisation

- Add the remaining Tina collections incrementally.
- Extend changes to page content, navigation, colours, typography, and layouts.
- Use repository changes and appropriate validation for code edits; verify the
  agent execution mechanism before promising arbitrary code generation or testing
  inside the MCP server. MCP provides tools, not a coding runtime by itself.
- Keep service authentication, credentials, and deployment controls outside the
  father's ordinary site-editing permissions. Review tool-service changes separately.

Done when: agreed examples of content and design requests become reviewable PRs,
with appropriate checks, previews where supported, and a recovery path.

## First setup decisions

The next step for milestone 1 is a Netlify deploy preview and remote ChatGPT verification. Before connecting
protected tools, confirm:

- The ChatGPT accounts/workspace and private connection options available to both users.
- Confirm the live site uses this Netlify project and supports the new `/mcp` function.
- The two allowed identities and sign-in provider.
- GitHub App ownership and installation on this repository.
- The S3 bucket, image prefixes, and stable image delivery host before milestone 5.

Make credentials available through the selected hosting provider's secret settings,
not documents, chat messages, or source files.
