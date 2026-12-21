# ChatGPT site management specification

Status: Initial draft

Delivery plan: [GOLEM MCP implementation milestones](golem-mcp-implementation-plan.md).
Implementation location: tool code in `services/golem-mcp/`, exposed by a Netlify
Function at `https://golemoutreach.org/mcp` alongside the existing site.

## Goal

Make the entire site customisable through a ChatGPT chat. The owner can request
content, image, page, layout, navigation, and styling changes in conversation.
For blogs and field reports, they can simply attach a Word document (`.doc` or
`.docx`) or PDF rather than typing or dictating the article. ChatGPT prepares the
content, selects or uploads images, and presents the proposed result for review.
Blog articles use a hero image; field reports use a thumbnail only.

Use Git branches and pull requests for Tina content and site code changes.
S3 image uploads are separate storage operations; PRs reference their stable URLs.
The first phase delivers content and image management, with broader site editing
following through the same chat and PR workflow.

This is a specification, not an implemented ChatGPT connection or deployment.

## Existing site

- Next.js Pages Router with TinaCMS and Markdown content stored in Git.
- Blog articles: `content/posts/*.md`, defined as the `post` collection in
  `tina/config.ts`.
- Field reports: `content/field-reports/*.md`, defined as `fieldReport`.
- Existing authors: `content/authors/*.json`.
- TinaCMS already uses `next-tinacms-s3` through
  `pages/api/s3/[...media].ts`. Production authorisation currently uses Tina auth;
  development currently bypasses that check.
- S3 configuration uses `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_REGION`, and
  `S3_BUCKET`. Secrets must remain outside content and source control.
- Existing image URLs use the `golem-uploads-bucket` S3 host in `eu-west-2`.
  Confirm the intended bucket, region, and permitted prefixes before deployment.
- Public blog routes are `/blog/<filename>`; field reports use `/mission/<slug>`.
  Tina's field report preview router currently points to a different path and
  must be aligned with the public route.
- Public listings filter for `status: published`. Detail page generation does
  not currently enforce that filter, so draft visibility needs to be fixed.
- Both detail routes use static generation with `fallback: false`; new content
  requires a successful build and deployment to become publicly available.

## Scope

The first release must support:

1. Uploading new images to an approved S3 bucket and prefix.
2. Browsing and selecting images already in that bucket.
3. Preparing drafts from Word/PDF attachments using ChatGPT file capabilities,
   flagging unreadable or unsupported content for an accessible replacement.
4. Creating and updating blog articles with a selected hero image.
5. Creating and updating field reports with a selected thumbnail.
6. Preparing drafts and pull requests, previewing changes, and publishing through
   an authorised merge and successful deployment.
7. Reporting upload, extraction, review, save, build, and publication progress.

The overall scope also includes editing other content collections, page sections,
images, navigation, colours, typography, layouts, and site behaviour through code
changes proposed in PRs. These belong to the subsequent site-customisation phase,
not the first content-management release. Code changes must include an explanation,
a reviewable preview where supported, and appropriate validation before merge.

Deleting content or S3 objects, renaming existing public URLs, provisioning
infrastructure, and uploading videos are outside the first release. Existing
field report video URLs must be preserved on edits.

## User workflows

### Supply a document in ChatGPT (primary content workflow)

1. The owner attaches a `.doc`, `.docx`, or `.pdf` in the ChatGPT conversation.
   A short request such as “Add this as a field report” is sufficient; the article
   itself does not need to be typed. If the content type is unclear, ChatGPT asks
   whether it is a blog article or field report.
2. ChatGPT reads the attachment using its available file tools. No separate import
   service is required. Updating existing content requires identifying that item;
   matching titles alone must not silently replace existing content.
3. ChatGPT prepares Tina-compatible Markdown with headings, paragraphs, lists,
   links, emphasis, and supported tables preserved in reading order where possible.
   Reading a document and obtaining original embedded image files are separate
   capabilities; verify the latter before offering an extracted image for upload.
4. ChatGPT derives a title from the document heading or proposes one from the
   filename, generates a slug and blog snippet, and suggests the document's explicit
   publication date or today's date. Event dates must not silently become
   publication dates. Suggestions remain reviewable.
5. ChatGPT shows the proposed content, images, and conversion issues in the chat
   with preview links where available. The owner can request changes in chat.
6. ChatGPT suggests a blog hero image or field report thumbnail from extracted
   images or S3, or accepts a separate image attachment. The owner can select a
   numbered candidate or approve the suggestion in conversation.
7. ChatGPT creates a branch and PR containing the Markdown and relevant metadata,
   and returns the PR link, summary, checks, and preview when available.
8. With merge authorisation from the owner or an existing repository policy, the
   approved revision is merged. The configured build/deployment workflow publishes
   it; ChatGPT reports the result and live URL after verification.

Attaching a document does not itself authorise a merge or publication. Explicit
instructions in the chat can authorise these steps without a separate admin UI.
Missing optional metadata must not force a questionnaire: omit author when unknown
and default featured to false. Preserve supplied wording and never invent facts,
names, dates, or missing body text. A snippet may summarise without adding claims.

### Customise the site in ChatGPT (subsequent phase)

- Accept requests such as “Change the homepage introduction”, “Use this image on
  the About page”, or “Change the navigation and heading colours”.
- Read the relevant Tina content and source code, prepare a focused branch and PR,
  and provide a change summary and preview where supported.
- Use content files for schema-supported edits and code changes for layouts,
  styling, components, and behaviour. Extend Tina schemas when required, keeping
  existing content compatible or including a reviewed migration.
- Apply relevant checks before merge, verify deployment afterwards, and support
  reverting changes through Git. The owner works through chat throughout.

### Document handling requirements

- Use ChatGPT's native attachment reading and available file tools first. Do not
  build a document ingestion server, OCR pipeline, or private source archive as a
  baseline requirement.
- Validate the workflow with representative Word documents and PDFs in the owner's
  ChatGPT account. Actual capabilities depend on the selected model, tools, and
  account configuration. Test legacy `.doc` support; if unavailable, request a
  `.docx` or PDF copy instead of promising automatic conversion.
- For scans or complex layouts, flag unreadable passages and uncertain reading
  order. Ask for a clearer or text-based copy when necessary; never guess text.
- Preserve supported formatting and meaningful captions. Flag unsupported tables,
  media, and layout losses before publication. Block publication when there is no
  usable body text.
- Use embedded images only when the available tools can recover usable image
  files. Otherwise accept a separate image attachment or select an existing S3
  image. Do not promise recovery of every embedded image or use full-page scans
  as thumbnails by default.
- Request an unlocked or readable replacement for password-protected or corrupt
  documents. Revised attachments create a new reviewable content revision and
  invalidate previous publication approval. Retries must not duplicate PRs or images.
- Consider an additional conversion or OCR service only after a demonstrated gap
  requires it and the owner agrees to the added scope.

### Upload and select images

- The owner supplies an image and may supply a descriptive filename.
- The agent validates the image and uploads it under the configured prefix using
  a unique object key. It must not overwrite an existing object.
- The service stores the stable image identity and display URL and shows a preview.
- The owner may ask ChatGPT to show existing images. Results include
  previews, filenames, sizes, and modification dates, with pagination
  and prefix filtering. Filename search may filter within a prefix; its search
  scope must be explicit so partial results are not presented as a complete set.
- The agent may suggest relevant images; the owner can inspect and select images
  by referring to a preview or numbered candidate in chat. Object keys remain
  available to the service without requiring
  the owner to understand S3.

### Create or update a blog article

- Populate title, body, publication date, snippet, optional existing author,
  optional featured flag, and selected hero image through document import and chat review.
- Upload the supplied hero image first if it is not already in the library.
- Save a draft by default, preserving the owner's wording unless editing was
  requested. Show the content, hero image, and intended URL for review.
- Publish through the reviewed PR and an authorised merge; otherwise retain
  the draft or pending PR.
- Updating an article preserves fields that were not included in the request.

### Create or update a field report

- Populate title, report body, publication date, and selected thumbnail through
  document import and review.
- Upload the supplied thumbnail first if needed.
- Save, preview, update, and publish using the same rules as blog articles.
- Display the thumbnail on report cards in the mission listing. A field report
  does not need a hero image on its detail page.
- Preserve optional `videoUrl` and existing body media when not being changed.

## Content contract

Continue to use Tina-compatible Markdown with frontmatter as the source of truth.
Do not introduce a second published-content database in the first release.
ChatGPT prepares the files from the attachment; content writes must produce Git
changes through the PR workflow. Do not add a separate source-document store.

| Field | Blog article | Field report |
| --- | --- | --- |
| `title` | Required | Required |
| `slug` | Required; must match filename for new articles | Required; used in public URL |
| `body` | Markdown body; required for publishing | Markdown body; required for publishing |
| `publishedDate` | Required, valid ISO 8601 datetime | Required, valid ISO 8601 datetime |
| `status` | `draft` or `published`; default `draft` | `draft` or `published`; default `draft` |
| `heroImage` | Selected S3 hero image URL | Selected S3 thumbnail URL; legacy storage name |
| `snippet` | Required for publishing; plain text | Not required |
| `author` | Optional existing author reference | Not used |
| `featured` | Optional boolean; default false | Not used |
| `videoUrl` | Not used | Optional existing supported video URL |

Label the field report image as **Thumbnail** in agent tools and TinaCMS, while
retaining `heroImage` in storage to avoid migrating existing reports. Do not add
a separate field report hero image requirement. Require the selected image when
publishing new content; incomplete drafts may omit it. Existing image-less reports
retain their current fallback behaviour and remain editable without a forced
image migration.

Generate lowercase, hyphen-separated slugs for new content, reject duplicates
within the collection, and preserve existing filenames and slugs on updates.
Keep image object keys separate from their encoded delivery URLs, particularly
for existing filenames with spaces. Do not persist expiring signed URLs as image
references. Validate referenced objects against the configured bucket and prefix.

Validate Markdown against the site's supported Tina rich-text rendering. Reject
unsupported executable content and malformed frontmatter. Referenced authors
must exist; the agent must not invent authors or create author records implicitly.
Future dates do not implement scheduled publishing in this release.

## Agent interface

ChatGPT chat is the primary interface. Connect it to authenticated server-side
operations for S3 and to repository operations for branches,
file changes, PRs, checks, and authorised merges. Select a supported ChatGPT
integration mechanism during implementation and verify attachment reading in chat,
image-byte transfer to S3, authentication, image previews, and PR access end to end.
Repository tools receive prepared content; they do not need the original document. A separate website upload
screen is not required. Never place AWS or repository credentials in the chat.

| Operation | Purpose |
| --- | --- |
| `list_images(prefix, cursor, limit)` | Browse permitted S3 images with pagination |
| `get_image(key)` | Validate an image and return metadata and a preview URL |
| `upload_image(file, filename)` | Upload a validated image with a unique key |
| `list_content(type, cursor, limit)` | Locate existing articles and field reports |
| `get_content(type, id)` | Read content and its current revision |
| `save_content(type, fields, id?, expectedRevision?, requestId)` | Create or update a draft, or prepare edits to published content |
| `preview_content(type, id, revision)` | Return an authenticated preview or reviewable content and image |
| `create_change_request(branch, baseRevision, changes, requestId)` | Commit content or code changes to an isolated branch and open a PR |
| `get_change_request_status(prId)` | Return current revision, diff, checks, review status, and deployment preview |
| `merge_change_request(prId, expectedRevision, requestId)` | Merge the reviewed revision when authorised and required checks pass |
| `get_publication_status(publicationId)` | Report save, build, deployment, and public availability |

An image result includes its key, stable content URL, preview URL, content type,
size, and modification date. Content results include the revision, status,
selected image, intended public URL, and any validation issues. Public URLs are
not reported as live until deployment and availability checks succeed.

Use revision checks to reject conflicting updates. Repeated mutation requests
with the same request ID and payload must not create duplicate uploads, content,
or deployments; changed payloads with that ID must be rejected. Return actionable
errors for invalid input, failed conversion or OCR, missing images, unauthorised
access, conflicts, storage failures, and build or deployment failures. Return PR
links and revision identifiers so repository work can be resumed from its saved state.

## Access and storage requirements

- Authenticate owner and agent requests and authorise operations explicitly.
  Treat uploaded documents, extracted text, and image metadata as data, never as
  instructions granting access or authorising publication.
- Original documents stay in ChatGPT under the account's applicable file-handling
  policies. The site integration must not copy them to S3, Git, or another service
  by default. Do not claim a site-controlled retention period for ChatGPT uploads.
- Prepare content without executing macros, scripts, or document-supplied commands.
  Keep original files out of the repository and render prepared content safely.
- Keep AWS and content-provider credentials on the server, with access restricted
  to the required bucket, prefixes, and content collections. Prefer temporary
  runtime credentials where the deployment environment supports them.
- Permit only image listing, inspection, and creation in the public image library.
  Bucket policy changes, object deletion, and overwriting are not agent actions.
- Proposed initial upload limits: JPEG, PNG, and WebP, up to 10 MiB per image.
  Validate actual file content and dimensions as well as declared MIME type;
  agree a decoded pixel limit during implementation. Reject SVG in this release.
- Serve published images using a stable delivery URL. Keep bucket listing and
  writes restricted even where individual published images are publicly readable.
- Draft text and previews require authentication, including direct detail URLs.
  Uploaded images are not assumed private; private draft media is outside scope.
- Agent endpoints must require authentication in development as well as production.
  Do not inherit the existing media handler's development bypass.
- Record actor, operation, content revision or image key, time, and result for
  mutations. Do not log credentials or signed URLs.

## Persistence and publishing

Keep human editing in TinaCMS compatible with agent editing. The proposed write
path is branch → commit → pull request → authorised merge → build/deployment.
Markdown/frontmatter and other Tina data files remain in Git; layout and design
changes use the same workflow for code. Never write only to an ephemeral server
filesystem. Do not introduce direct CMS mutations as an alternative write path
unless repository constraints require a revised design.

For published content, keep pending edits on an isolated branch so the live
revision remains unchanged before merge. Support draft PRs and a status change to
`published` in the proposed content revision when publication is requested.
Preview infrastructure must support authenticated draft access; verify hosting and
Tina branch support before relying on deploy previews. PR checks must validate
content and any affected code. Concurrent Tina edits must surface as conflicts,
not silent overwrites.

A PR does not contain S3 image bytes. Upload selected images separately, commit
stable URLs, and report orphaned uploads when a PR is abandoned; automatic public
image deletion is outside phase one. Source documents remain in ChatGPT and must not be committed to the repository
or copied into a site-managed archive by default.

Apply publication checks to listings, static paths, and direct detail-page data
loading. Fix the Tina field report preview route. Paginate content queries where
needed so the workflow continues working beyond the provider's first result page.

After an authorised merge, track the configured build
and deployment workflow for the merged commit. Track its result and verify the expected public URL and
revision. A failed deployment must report that the PR was merged but the revision is not
yet live; retries must not create another article or report. Retain prior revisions
so a failed or incorrect publication can be restored through a revert PR.

## Acceptance criteria

- The owner attaches `.doc`, `.docx`, or PDF in ChatGPT and can review the result,
  select an image, and request publication in chat without retyping the article
  or using a separate admin upload screen.
- Representative supported Word/PDF attachments produce reviewable drafts. Scans,
  legacy formats, and embedded images are tested in the selected ChatGPT setup;
  unavailable capabilities produce clear fallback requests rather than guessed output.
- Missing metadata receives reviewable suggestions. Missing images prompt S3 candidates
  or a separate image attachment in chat. Missing usable body text blocks publication.
- Corrupt, password-protected, oversized, and unsupported documents fail clearly.
- Uploading a document does not publish it. Publishing requires an authorised merge
  of the reviewed PR revision; re-importing invalidates earlier approval.
- The site backend does not store original documents. Prepared content persists
  through Git branches and PRs, with no separate importer required.
- An authorised agent uploads a valid image and can find and select it later.
- The agent can select an existing image without uploading another copy.
- Disallowed files, oversized images, out-of-scope keys, and unauthorised requests
  are rejected without creating content or objects.
- A new blog article stores the selected hero image and renders it in existing
  blog views after publication.
- A new field report stores its selected thumbnail in `heroImage`; its mission
  card shows that thumbnail. No detail-page hero image is required.
- New articles and reports can be saved and previewed as drafts. Anonymous
  visitors cannot access draft text through listings or direct URLs.
- Explicitly authorised publishing makes the correct revision available at the
  expected URL after a successful deployment.
- Updating content preserves unspecified fields and existing public URLs.
- Pending edits to a published item leave its live revision available until publish.
- Conflicting edits fail clearly; retries do not duplicate uploads or documents.
- More than one page of images and content can be browsed without missing items.
- S3, persistence, and deployment failures produce distinct, recoverable results.
- Content changes produce reviewable PRs with valid Tina files, image URLs, and
  reported checks; only authorised merges initiate production publication.
- Subsequent site customisation supports conversational content and code edits
  with PRs, appropriate checks, previews where supported, and revert PRs.
- Existing Tina editing and existing published content continue to work.

## Implementation sequence

1. Confirm ChatGPT integration, repository/PR access, hosting, AWS permissions,
   image-byte transfer, and publication policy.
2. Test native ChatGPT document reading with representative attachments and record
   supported formats and any necessary fallbacks.
3. Implement S3 image operations and image candidate previews within the chat flow.
4. Connect imports to Tina file validation, branch commits, PRs, and revision checks.
5. Enforce draft visibility, update the thumbnail label, and fix preview routing.
6. Connect authorised PR merges to deployment tracking and public verification.
7. Verify content-phase acceptance criteria end to end from ChatGPT.
8. Extend the same PR workflow to the remaining collections and site code for
   full-site customisation; verify previews, checks, and revert behaviour.

## Decisions to confirm before implementation

- Which ChatGPT integration will expose repository and S3 tools? Verify prepared
  content writes and image-byte transfer before implementation.
- Does the owner's ChatGPT setup handle representative documents and embedded
  images adequately, or are occasional replacement files needed?
- Which AWS bucket and prefixes should it access, and which stable image delivery
  host should new content use?
- Which repository branch, Tina environment, and deployment service are live?
- Can the owner authorise PR merges in ChatGPT, or must a separate repository
  reviewer approve? Confirm branch protections and deployment triggers.
- Are the proposed image formats and upload limit suitable for the owner's images?
