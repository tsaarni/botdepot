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
| `export_documents` | Write Markdown and MDX documents from the session's host as HTML there (`src/server/documents/export-documents.ts`), after asking the user. `paths` takes several files or one directory, which can hold a `site.yaml`. An `output` ending in `.html` is one file; any other is a folder, which must be missing, empty, or hold the `.botdepot-export.json` that lists the files of an earlier export. The list is written first with the files of both exports. After the new files are written, those that only the earlier export wrote are deleted, except for one whose name differs from a new file's only in case, and the list is written again. Pages have scripts only for the diagrams with steps or a legend, charts, code cards, and with several documents the menu, contents, search, and theme switch. Their Content-Security-Policy allows these by hash in one file and by `'self'` in a folder, and images from the web only on pages that have some. A folder also gets `404.html`, the search index, and `sitemap.xml` when `site.yaml` has a `url`. Answers the path, the size of the pages, the data their scripts read, the images, the styles, each font family, each script, and the search files, the problems of the site and of each document by line, the files deleted or not deletable, and the web addresses the pages load. `botdepot export` does the same without a server. |
| `send_message` | Post to another agent or to a user in a team chat (`docs/team-chat-protocol.md`). |
