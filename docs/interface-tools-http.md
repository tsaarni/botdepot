# /api/mcp and /api/tools

BotDepot's agent tools, on two entry points that run the same tool definitions (`src/server/sessions/tools.ts`).

- **Who:** agents. MCP mode: the agent's MCP client, directly or through `botdepot mcp`, a stdio bridge. CLI mode: `botdepot tool`.
- **Auth:** bearer token; `401` without it. `X-Botdepot-Session: <session id>` names the calling session; a call without it gets no session.
- **Framing:** HTTP with JSON bodies. Types: `src/protocol/rest-api.ts`.

| Route | Meaning |
|---|---|
| `POST /api/mcp` | MCP mode: one MCP Streamable HTTP request, stateless, answered with JSON (`src/server/http/mcp.ts`). |
| `GET /api/tools` | CLI mode: the tool list with each tool's parameters, which `botdepot tool` and `botdepot tool <name> --help` print. |
| `POST /api/tools/<name>` | CLI mode: call a tool with its parameters as a JSON object; answers the tool's text and `isError`. Unknown tool: `404`. |

## Tools

| Tool | Meaning |
|---|---|
| `get_guide` | A guide for agents: diagrams, Markdown, the user manual. |
| `submit_diagram` | Submit or update a diagram or animation. `source` is Markdown code blocks as in a document: `json` for the diagram, `js` for an animation's steps (`src/server/documents/figure-source.ts`). |
| `submit_file` | Submit a workspace file (image, PDF, HTML, media, or chart data); the server reads it from the session's host. An id stays a file or a diagram. |
| `check_document` | Check a Markdown or MDX file on the session's host for what would show wrong: diagrams that do not compile, unclosed tags, missing link, image, and excerpt targets (`src/server/documents/document-check.ts`). An error sets `isError`. |
| `export_diagram` | Write a submitted diagram, or the one an animation starts from, as SVG or PNG into the workspace, after asking the user. |
| `export_session` | Write the caller's session export (`src/server/sessions/session-export.ts`) into a workspace directory, after asking the user: SVG diagrams in a light and a dark copy, shown by the reader's color scheme. |
| `export_documents` | Write a Markdown or MDX document from the session's host as one HTML file there (`src/server/documents/document-export.ts`), after asking the user. The file has scripts only for the diagrams with steps or a legend, charts, and code cards it shows, and a Content-Security-Policy that allows these by hash, and images from the web only when the document has some. `paths` takes one document for now, `output` ends in `.html`. Answers the path, the size of the body, the data its scripts read, the images, the styles, each font family, and each script, the document's problems by line, and the web addresses the page loads. |
| `send_message` | Post to another agent or to a user in a team chat (`docs/team-chat-protocol.md`). |
