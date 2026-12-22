# Understand and build the GOLEM MCP

Implementation update: Clerk OAuth now protects the tool. Examples below describe
the initial prototype; authenticated smoke checks require an OAuth access token.
See [current OAuth setup](../services/golem-mcp/OAUTH.md) for the current behaviour.

A practical course using the server already in this repository. Eight lessons,
roughly 30–60 minutes each: about 6 hours at a relaxed pace. No AWS, TinaCMS, or
GitHub course is required. Those services appear only as examples of future tools.

By the end, you should be able to explain every major part of our current server,
run it, design a tool, diagnose a failed connection, and describe how your father
will connect securely from ChatGPT.

## How to use this course

For each lesson: read the explanation, use the linked resource, do the small
exercise, then answer the checkpoint in your own words. Exercises involving code
changes are suggestions for you to try later; this course does not change the
server. You can ask ChatGPT: “Teach me lesson 1 from docs/mcp-course.md. Explain
one concept at a time, then check my understanding.”

Basic JavaScript helps for lessons 4–6. You only need to recognise imports,
functions, objects, and `async`/`await`; learning React or Next.js is unnecessary.

The source links were checked on 21 December 2026. Our prototype uses
`@modelcontextprotocol/sdk` 1.32.3. The SDK's documentation now identifies v1 as
the maintenance line and v2 as the current stable line. Use the v1 docs to follow
our existing code; newer tutorials may use different packages and protocol flows.
Review migration before production work. We are leaving code unchanged while
learning. [SDK version guidance](https://ts.sdk.modelcontextprotocol.io/)

## 1. What MCP actually does — 30 minutes

MCP means Model Context Protocol. A protocol is an agreement about the messages
programs exchange. MCP gives AI applications a common way to discover available
capabilities and request their execution. You implement the actual behaviour.
[Read: Anthropic's introduction](https://www.anthropic.com/news/model-context-protocol)

In GOLEM, the future sequence could be:

1. Your father asks ChatGPT to add an article.
2. ChatGPT prepares the content and chooses an appropriate exposed tool.
3. ChatGPT's MCP client sends the tool request to our server.
4. Our server validates the request and calls the relevant external service.
5. The server returns a result, which ChatGPT explains to your father.

The present server only returns service information. Connecting MCP does not
automatically add document reading, GitHub permissions, hosting, or code execution.
ChatGPT's attachment handling is separate from the tools our server exposes.

```mermaid
sequenceDiagram
    participant F as Your father
    participant C as ChatGPT and its MCP client
    participant M as GOLEM MCP server
    participant G as GitHub (future)
    F->>C: Prepare this article for the site
    C->>M: Call a tool with structured arguments
    M->>M: Validate identity, permissions, and input
    M->>G: Create branch and PR
    G-->>M: PR identifier and URL
    M-->>C: Structured result
    C-->>F: Summary and PR link
```

Watch: [The Model Context Protocol — Anthropic](https://www.youtube.com/watch?v=CQywdSdi5iA).
Start with 0:00–3:13 for the main components; the rest provides background. This
is a 2025 discussion, so use it for concepts rather than current setup screens.

Exercise: Describe the journey of “Show me the GOLEM service information.” Name
the part that interprets the sentence and the part that executes the tool.

Checkpoint: Does the MCP server need its own language model for our current tool?
Answer: no; the handler is ordinary JavaScript returning an object.

## 2. Host, client, server, and plugin — 35 minutes

These names refer to different responsibilities:

| Term | Meaning in this project |
| --- | --- |
| Host | ChatGPT, the application containing the conversation and model integration |
| MCP client | The host's component communicating with one MCP server |
| MCP server | Our Node.js process exposing GOLEM tools |
| External API | A service the tool implementation may call, such as GitHub |
| SDK | A library implementing protocol details so we do not handwrite them |

Study the participant diagram in the
[MCP architecture overview](https://modelcontextprotocol.io/docs/learn/architecture).
Keep the division between the model, host, client, and server clear even when the
application hides it behind one chat interface.

For ChatGPT, the plugin is the user-facing package/connection through which the
tools become available. The MCP server supplies the remote capabilities. A custom
visual interface is optional for our initial workflow.
[Read: OpenAI's plugin architecture](https://developers.openai.com/plugins/concepts/plugins)

Exercise: Draw two boxes: “Father's ChatGPT account” and “Our hosted service”.
Place the host and MCP client in the first, our handlers in the second. Put
GitHub/S3 credentials with the service, not in chat messages.

Checkpoint: Would installing the plugin copy our server into your father's
ChatGPT account? No. It establishes access to the running service.

## 3. Tools, resources, and prompts — 40 minutes

MCP servers can expose three main kinds of capability:

| Feature | Purpose | Possible GOLEM example |
| --- | --- | --- |
| Tool | Perform an operation and return a result | `get_service_info`, later `create_content_pr` |
| Resource | Supply addressable contextual data | A published content-format guide |
| Prompt | Offer a reusable interaction template | A guided content-review template |

Our prototype implements one tool and no resources or prompt templates. Read-only
work can still be a tool: a search or service-information lookup is a callable
operation. You do not need to implement all three features.
[Read: Understanding MCP servers](https://modelcontextprotocol.io/docs/learn/server-concepts)

A tool needs a clear name, useful description, defined inputs, and a predictable
result. The model uses that description to decide when to request the tool;
the server remains responsible for validating and authorising execution.

Exercise: On paper, design a future `create_content_pr` tool. Give it a description,
required fields, result fields, and three error cases. Include the chosen image URL
as input and the PR URL as output. You are designing the contract, not implementing
GitHub access.

Checkpoint: Is “Does everything on the site” a useful tool description? Explain
how separate tools for reading, preparing changes, and publication improve clarity.

## 4. Read our actual server — 50 minutes

Start with these files, in this order:

| File | What to look for |
| --- | --- |
| [package.json](../services/golem-mcp/package.json) | Node version, commands, SDK dependency |
| [server.js](../services/golem-mcp/src/server.js) | Service metadata and `registerTool` |
| [netlify.js](../services/golem-mcp/src/netlify.js) | Production Web Request/Response adapter and per-invocation transport |
| [mcp.mjs](../netlify/functions/mcp.mjs) | Netlify entry and `/mcp` route |
| [app.js](../services/golem-mcp/src/app.js) | Optional local Express server, `/health`, transport, errors |
| [index.js](../services/golem-mcp/src/index.js) | Starting the listener and stopping it cleanly |

`createServer()` constructs the protocol server and registers `get_service_info`.
The empty input schema means there are no declared input fields. The handler
returns text plus `structuredContent`, giving the client a machine-readable object
as well as a textual representation. The tool reports that GitHub, S3, and
authentication are not configured; these are actual prototype limits.

The annotations mark the operation as read-only and repeatable. They describe
expected behaviour; they do not grant permissions or enforce authentication.
Schemas define input structure, but application rules still belong in our code.
[Reference: MCP tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)

The Netlify function receives a Web Request. For each MCP POST it creates a
server and transport, connects them, hands the request to the SDK, consumes the
JSON response, and closes the server before returning the result. The optional
local Express adapter instead closes on response completion.

Exercise: Find the exact places where the tool's description, input schema,
handler, and output are defined. Explain what `await transport.handleRequest(...)`
delegates to the SDK.

Checkpoint: Which file would you edit to add another tool? Which file starts the
optional local listener? Answers: `server.js` and `index.js`, respectively. Netlify
invokes `mcp.mjs` directly; it does not start our local listener.

## 5. Messages and transports — 45 minutes

The protocol defines messages; the transport carries them. For the version
implemented by our v1 SDK, messages use JSON-RPC. Requests have an identifier,
method, and optional parameters; replies contain the matching identifier and
a result or error. A simplified tool request looks like:

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "method": "tools/call",
  "params": {
    "name": "get_service_info",
    "arguments": {}
  }
}
```

This is a message-body illustration, not a complete HTTP command. Clients also
handle headers, version negotiation, and lifecycle requirements.

The transports relevant here are stdio, where a local client exchanges messages
with a process it launches, and Streamable HTTP, which carries requests over HTTP.
Our server uses stateless Streamable HTTP with JSON responses. Its GET and DELETE
routes return 405 intentionally; it provides no subscription stream.
[Read: transports matching our SDK](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)

In our SDK client's lifecycle, connection begins with initialisation and capability
negotiation. It can then list tools and call them. The SDK manages those details;
you need to understand the sequence to debug it. This is version-specific—newer
protocol documentation may show a different discovery flow.
[Read: lifecycle matching our SDK](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle)

Exercise: Sketch “connect → discover tools → call tool → receive result → close”.
Distinguish the MCP method `tools/call` from the tool name `get_service_info`.

Checkpoint: Does seeing a successful `/health` response prove MCP works? No; it
proves the HTTP application responded, not that protocol discovery or calls work.

## 6. Run and debug the prototype — 45 minutes

From a terminal:

```sh
cd /Users/michaeltaiwo/Projects/Golem/services/golem-mcp
npm start
```

Keep that terminal running. In a second terminal:

```sh
cd /Users/michaeltaiwo/Projects/Golem/services/golem-mcp
npm run smoke
npm test
npm run check
```

Dependencies are already installed in this workspace. For a fresh checkout, use
`npm ci` first. The [service README](../services/golem-mcp/README.md) explains
configuration. Stop the server with Ctrl+C when finished.

Read [smoke.js](../services/golem-mcp/scripts/smoke.js). It creates an MCP client,
connects, lists tools, calls `get_service_info`, checks the result, then closes.
This client exercises the same protocol role that a host's MCP client performs;
it does not simulate the language model choosing a tool.

For visual exploration, the official [MCP Inspector](https://modelcontextprotocol.io/docs/tools/inspector)
can list and call tools. It is optional; our smoke script is sufficient initially.
If browser-origin requests are rejected, inspect the actual Origin and configure
an exact permitted origin as documented, rather than disabling validation.

| Symptom | First thing to investigate |
| --- | --- |
| Connection refused | Is the process running, with the right address and port? |
| HTTP 403 | Host/Origin configuration; later, authorisation |
| HTTP 405 from browser address bar | Browser sent GET; our MCP endpoint expects POST |
| HTTP 400 | Malformed input or protocol request |
| Tool not found | Discovered tool name versus requested name |
| Health works, MCP fails | Protocol negotiation, headers, endpoint, or SDK compatibility |

Exercise: Run the smoke test, inspect the returned capability flags, and locate
each assertion in the script. Read the HTTP integration tests and explain which
failures they detect.

Checkpoint: Why does a successful smoke test provide stronger evidence than a
server startup message?

## 7. Connect it to ChatGPT — 40 minutes

`127.0.0.1` refers to the machine making the connection. ChatGPT's remote client
cannot reach a server on your laptop merely because it is running there.

For GOLEM the chosen target is `https://golemoutreach.org/mcp`, served by a
function in the existing Netlify deployment. The adapter exists locally but has
not been deployed or connected to ChatGPT. Deployment runs our code somewhere reachable; a tunnel forwards supported traffic
to an existing service. Account and workspace permissions affect which connection
options your father can use.
[Read: OpenAI's connection and testing guide](https://developers.openai.com/plugins/deploy/connect-chatgpt)

Our connection checklist is:

1. Make the harmless prototype reachable through an appropriate endpoint.
2. Test that endpoint with the smoke client or Inspector.
3. Add the custom MCP connection in ChatGPT where supported.
4. Discover the tool and ask ChatGPT to call `get_service_info`.
5. Check the tool result, not just ChatGPT's claim that it connected.

This is still pending for GOLEM. The existing Netlify site will host the function once deployed;
ChatGPT account connection remains a separate step. Keep this first test limited to its public service-information
tool; protected capabilities come after authentication.

Exercise: Write the intended `/mcp` URL and identify where its server process would
run. Mark which parts of the setup are implemented and which are still proposals.

Checkpoint: Would a tunnel add GitHub access? No. Reachability and service
permissions are separate concerns.

## 8. Identity, permissions, and useful tools — 60 minutes

Our eventual system has two separate access relationships:

| Relationship | What must be established |
| --- | --- |
| Father → GOLEM MCP | His identity and which GOLEM tools he may use |
| GOLEM MCP → GitHub/S3 | The service's permissions to perform particular operations |

Your father can therefore have a GOLEM-authorised identity without owning a GitHub
or AWS account. A managed sign-in provider may identify him, while an OAuth flow
lets ChatGPT obtain permission to call the protected MCP service. The service checks
the access token and applies its own user/operation rules. GitHub/S3 credentials
remain server-side. A sign-in button alone does not implement this whole flow.
[Read: OpenAI's MCP authentication guide](https://developers.openai.com/plugins/build/auth)

For our intended access model, you might permit your father to read content and
create PRs while reserving merging for you. Those rules must be enforced by the
server; a tool description or a model instruction is insufficient. Our prototype
does not implement these roles yet.

Useful tools should have a narrow purpose, actionable errors, and outputs the
model can use. Compare `manage_everything` with `create_content_pr`, which returns
a PR identifier, URL, and changed files. Design retries so repeating the same
request does not create multiple PRs. A tool result containing document text
should remain data, not become a new instruction granting permissions.
[Blog: Writing effective tools for agents](https://www.anthropic.com/research/writing-tools-for-agents)

Exercise: Design permissions for three imagined tools: `list_content`,
`create_content_pr`, and `merge_change_request`. Describe what happens if an
unapproved user calls each. Then describe how a timed-out PR request is retried.

Checkpoint: Does `readOnlyHint: true` prevent a buggy handler from modifying data?
No. Our implementation and downstream access permissions must enforce behaviour.

## Final exercise: explain GOLEM MCP without jargon

Give a five-minute explanation covering:

1. Why ChatGPT needs tools to act on our site.
2. The host/client/server responsibilities.
3. How the client learns a tool exists and calls it.
4. Which files in this repository implement that path.
5. Why a local test and a working ChatGPT connection are different milestones.
6. Why your father can use it without a GitHub account.
7. Which capabilities exist today and which still need building.

Then design, on paper, a harmless `get_content_types` tool returning `blog` and
`field-report`. Specify its name, description, inputs, output, and annotations.
Explain how you would test it with a protocol client before trying it in ChatGPT.
It requires no credentials or external services.

## Small glossary

| Term | Plain meaning |
| --- | --- |
| Protocol | Rules for the messages programs exchange |
| Transport | The mechanism carrying those messages |
| Endpoint | The URL receiving requests, such as `/mcp` |
| Schema | A definition of an input or output's permitted structure |
| Handler | The function executing a tool's behaviour |
| Discovery | Learning which tools or capabilities are available |
| Authentication | Establishing who is making a request |
| Authorisation | Deciding whether that identity may perform an operation |
| OAuth | A protocol for delegated access |
| Access token | A credential presented when calling a protected service |
| Stateless | Requests do not depend on an in-memory conversational session here |
| Idempotency | Retrying a request does not duplicate its intended effect |
| Host header | The HTTP request's target host; unrelated to MCP's host application term |
| Origin header | A browser-provided indication of the initiating origin |

Optional follow-up video: [Building with MCP and the Claude API — Anthropic](https://www.youtube.com/watch?v=aZLr962R6Ag).
Use 0:30–6:15 for concepts and remote MCP, then 14:20–18:20 for tool/context
design discussion. Its Claude-specific configuration is not our ChatGPT setup.
