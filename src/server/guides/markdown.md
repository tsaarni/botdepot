---
title: Markdown Response Components
summary: Syntax details for Markdown components, artifacts, file links, and in-session links in replies, and how `.mdx` documents differ.
---

# Markdown in BotDepot

Replies and `.mdx` documents render as GitHub Flavored Markdown plus the components below. Diagrams and submitted files work differently in a document: see Documents. Attribute values are literal strings. `{expressions}`, `import`, and `export` show as plain text, and other HTML or JSX tags show only their content. An unclosed tag, such as `<br>` or a bare `Vec<T>`, makes its whole block (paragraph, list, or table) plain Markdown without components, so keep generics in backticks.

## Components

- `<Diagram id="..." caption="..." />` — in a reply, shows the diagram submitted under that `id`; on its own line with blank lines around it; `caption` is optional and shows below the figure. Steps are in the diagram's JSON (guide `diagram`).
- Artifacts, in a reply only — `![caption](artifact:<id>)` on its own line shows a submitted file (an image, a player for video or audio, a card for others); `[text](artifact:<id>)` links it in a sentence. Resubmitting the `id` updates every reply.
  - An HTML page opens sandboxed in its own tab: scripts and `https:` CDNs work; it must be one file, without `localStorage` or cookies.
  - An HTML file linked from the workspace previews in the file viewer with less access: inline scripts work, and scripts, styles, and fonts load only from `cdn.jsdelivr.net`, `unpkg.com`, and `cdnjs.cloudflare.com`; no `fetch` or remote images.
- Workspace images — `![alt](path/to/shot.png)`, relative like an `<Excerpt>` path or absolute, shows the file as it is now; in a reply, submit it as an artifact to keep this version.
- `<Excerpt path lines highlight caption rev diff />` — `path` is relative to the session directory (in a document, to the document's own directory) or absolute; `lines` and `highlight` take `N` or `N-M`; `caption` is optional; `rev` shows the lines as they are at a git commit and `diff` their changes, as for links.
- `<FileTree>` — a directory layout from a nested list:
  ```mdx
  <FileTree>

  - src/
    - **server/** backend handlers
      - markdown.ts Markdown compiler
    - ...
  - package.json

  </FileTree>
  ```
- `<Columns>` + `<Panel label="...">` — two or three short panels, stacked on a narrow page. For a small change to one file, a `diff` code block reads better:
  ~~~mdx
  <Columns>
  <Panel label="Before">

  ```ts
  const user = await db.get(id);
  ```

  </Panel>
  <Panel label="After">

  ```ts
  const user = await cache.get(id) ?? (await db.get(id));
  ```

  </Panel>
  </Columns>
  ~~~
- `<Icon name tone spin />` — `name` is a lowercase kebab-case [Lucide](https://lucide.dev/icons) name; an unknown name renders nothing. `tone`: `muted`, `accent`, `success`, `warning`, `error`. `spin` animates loaders.
- `<SessionStatus status />` — a session status dot, for explaining BotDepot's session status. `status`: `idle`, `unread`, `connecting`, `running`, `waiting_permission`, `waiting_input`, `disconnected`, `error`, `ended`; an unknown status renders nothing.
- Math — TeX as `$x^2$` inline or in `$$` blocks; prices such as "$5 and $10" stay literal, but keep shell variables such as `$HOME` in backticks.
- GitHub alerts (`> [!NOTE]` etc.).
- A `diff` code block with `@@` hunks shows as a file diff with line numbers and changed words marked. Start it with `--- a/<path>` and `+++ b/<path>` to name the file and highlight it in that file's language.

## Documents

A report, review, or design the user will read and discuss is an `.mdx` file, anywhere in the workspace. Link it in your reply; the file viewer renders it and reloads it when you edit it. It takes every component here, with these differences:

- A diagram or chart is written in the file, between an opening and a closing tag, never `<Diagram />`, with blank lines around the fence. Its `id` is unique in the file, and guide `diagram` describes the JSON, for charts too. The user can quote its parts, which an image file does not allow:
  ~~~mdx
  <Diagram id="request-flow" caption="How a request is answered.">

  ```json
  {"nodes": {"client": "Client", "api": "API"}, "grid": ["client api"], "edges": ["client -> api: request"]}
  ```

  </Diagram>
  ~~~
- An animation, for what moves or changes over time, is written the same way: `<Animation id="..." caption="...">` around a `js` fence of steps and an optional `json` fence of the diagram it moves. Read guide `animation` first. It works only in a document.
- Nothing is submitted: show an image or link a file by its path, not `artifact:<id>`.
- Every path in the file (links, images, `<Excerpt>`, chart data) is relative to the file's own directory, or absolute.
- `[Findings](#findings)` links a heading or a diagram in the same file, `[the plan](plan.mdx#rollout)` one in another file. A reply links a section the same way: `[Findings](docs/review.mdx#findings)`.
- A numbered list with line links is a plain list here, without stepping; its links open the code in place of the document, and Back returns.
- Write links as `[text](target)`; reference links and footnotes show as plain text.
- Check the file after writing or editing it. The check reports diagrams that do not compile, unclosed tags, and missing targets by line. Fix what it reports before you reply.

The user quotes a section, selected text, or a diagram element from the rendered page. The quote names the source lines at that time; edit the file there, and keep heading texts and diagram ids stable so that links and quotes still find them.

## Links

- File links open the file viewer and highlight the linked lines or characters: `[timeline.tsx](src/web/features/timeline/timeline.tsx#L38-L55)`, `#L42C17-L42C25` for characters (1-based, inclusive, may span lines as `#L42C17-L44C3`), `[README.md](file:///abs/path/README.md)`.
- A file at a git commit, branch, or tag: `[listener.go](internal/listener.go?rev=f7b263a#L773-L782)`. The commit must be fetched (`git fetch origin pull/7703/head`), not checked out. Prefer a commit to a branch, which may move.
- A file's changes: `[listener.go](internal/listener.go?diff=main...f7b263a#L773-L782)`. `A...B` is what `B` changed since it split from `A`, as in a pull request; `A..B` compares two commits; `A` compares a commit with the file on disk. Line numbers are the newer side's.
- File walkthroughs — a numbered list where two or more items link to lines; the reader steps through the links in the file viewer. Items in reading order, one or two sentences each. A link title of `"bug"`, `"question"`, `"suggestion"`, or `"nit"` colors the number:
  ```mdx
  1. The reply is parsed by [parseReply](src/a.ts#L45-L66).
  2. Each link becomes a [CodeRange](src/b.ts#L21-L26), compared with [sameRange](src/b.ts#L28-L35 "question").
  ```
- `[Auth flow](#auth-flow)` jumps to a heading by its lowercase dash-separated slug; with duplicates, the nearest one above wins.
- `[Request flow](#request-flow)` jumps to a submitted diagram, and `[Auth Service](#request-flow--auth)` to an element in it by its id, with a brief highlight.
- `[the Dock](#ui:dock)` outlines a UI control on hover and flashes it on click; guide `manual` links every spot ID.
