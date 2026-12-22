---
title: Markdown Response Components
summary: Syntax details for Markdown components, artifacts, file links, and in-session links in replies.
---

# Markdown in BotDepot

Replies render as GitHub Flavored Markdown plus the components below. Attribute values are literal strings. `{expressions}`, `import`, and `export` show as plain text, and other HTML or JSX tags show only their content. An unclosed tag, such as `<br>` or a bare `Vec<T>`, makes its whole block (paragraph, list, or table) plain Markdown without components, so keep generics in backticks.

## Components

- `<Diagram id="..." caption="..." />` — on its own line with blank lines around it; `caption` is optional and shows below the figure. Steps are in the diagram's JSON (guide `diagram`).
- Artifacts — `![caption](artifact:<id>)` on its own line shows a submitted file (an image, a player for video or audio, a card for others); `[text](artifact:<id>)` links it in a sentence. Resubmitting the `id` updates every reply.
  - An HTML page opens sandboxed in its own tab: scripts and `https:` CDNs work; it must be one file, without `localStorage` or cookies.
  - A long document, such as a report, is an `.mdx` file: tags only, no imports or expressions. It can use every component here, and a diagram written in it as `<Diagram id="...">`, a ```` ```json ```` fence with the JSON, `</Diagram>`.
- Workspace images — `![alt](path/to/shot.png)`, relative to the session directory or absolute, shows the file as it is now; submit it as an artifact to keep this version.
- `<Excerpt path lines highlight caption rev diff />` — `path` is relative to the session directory or absolute; `lines` and `highlight` take `N` or `N-M`; `caption` is optional; `rev` shows the lines as they are at a git commit and `diff` their changes, as for links.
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
