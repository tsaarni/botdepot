---
title: Markdown Response Components
summary: Syntax details for Markdown components, artifacts, file links, and in-session links in replies.
---

# Markdown in BotDepot

Replies render as GitHub Flavored Markdown plus the components below. Attribute values are literal strings. `{expressions}`, `import`, and `export` show as plain text, and other HTML or JSX tags show only their content. Keep generics such as `Vec<T>` inside backticks.

## Components

- `<Diagram id="..." caption="..." />` — on its own line with blank lines around it; `caption` is optional and shows below the figure. Steps are in the diagram's JSON (guide `diagram`).
- Artifacts — after submitting a file, `![caption](artifact:<id>)` on its own line shows it, with the alt text as its caption (empty alt text shows none): an image inline, video or audio with a player, a diagram with its steps, any other file as a card; `[text](artifact:<id>)` links to it in a sentence. Each place that shows an artifact gives its own caption. An HTML page (a mockup, a proof of concept) opens sandboxed in its own tab: scripts and `https:` CDNs work, but it must be one file (relative links do not load) and has no `localStorage` or cookies. Replies show the copy kept at submission; resubmitting the `id` updates every reply. For a long document (a report, a design write-up), submit an `.mdx` file, which is MDX without code (tags only, no imports or expressions): it can use every component here, and a diagram written in it: `<Diagram id="...">`, a ```` ```json ```` fence with the diagram's JSON from guide `diagram`, then `</Diagram>`.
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
- Math — TeX as `$x^2$` inline or in `$$` blocks; prices such as "$5 and $10" stay literal.
- GitHub alerts (`> [!NOTE]` etc.).

## Links

- File links open the file viewer and highlight the linked lines or characters: `[timeline.tsx](src/web/timeline/timeline.tsx#L38-L55)`, `#L42C17-L42C25` for characters (1-based, inclusive, may span lines as `#L42C17-L44C3`), `[README.md](file:///abs/path/README.md)`.
- A file at a git commit, branch, or tag: add `?rev=<revision>` before the line range, as `[listener.go](internal/listener.go?rev=f7b263a#L773-L782)`. It reads the file from the repository that holds the path, so the commit must be fetched (`git fetch origin pull/7703/head`) but need not be checked out. Link a commit rather than a branch when the code may change later, such as a pull request under review: a commit never moves, so the link keeps pointing at the lines you meant. Line numbers are the file's at that commit.
- A file's changes: add `?diff=` with a git range, as `[listener.go](internal/listener.go?diff=main...f7b263a#L773-L782)`. `A...B` shows what `B` changed since it split from `A`, as a pull request does; `A..B` compares the two commits directly; `A` alone compares that commit with the file on disk. Line numbers are the newer side's. Link a diff where the reader should see what changed, and `?rev=` where they should read the code as it is.
- File walkthroughs — a numbered list where two or more items link to lines in a file, such as a code walkthrough or a tour of a config file; the reader steps from one line link to the next in the file viewer. Order the items in reading order, with one or two sentences per item explaining its links; items without one, such as a command to run, stay as context. A link title of `"bug"`, `"question"`, `"suggestion"`, or `"nit"` colors the item's number in the viewer:
  ```mdx
  1. The reply is parsed by [parseReply](src/a.ts#L45-L66).
  2. Each link becomes a [CodeRange](src/b.ts#L21-L26), compared with [sameRange](src/b.ts#L28-L35 "question").
  ```
- `[Auth flow](#auth-flow)` jumps to an earlier heading by its lowercase dash-separated slug; with duplicates, the nearest one above wins.
- `[Request flow](#request-flow)` jumps to a submitted diagram, and `[Auth Service](#request-flow--auth-service)` to an element in it, with a brief highlight.
- `[the Dock](#ui:dock)` outlines a UI control on hover and flashes it on click; guide `manual` links every spot ID.
