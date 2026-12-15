---
title: MDX Response Components
summary: Syntax details for MDX components, artifacts, file links, and in-session links in replies.
---

# MDX in BotDepot

Replies render as GitHub Flavored Markdown plus the MDX components below. Keep generics such as `Vec<T>` inside backticks.

## Components

- `<Diagram id="..." />` — on its own line with blank lines around it. Steps, `build`, and `caption` are in guide `diagram`.
- Artifacts — after submitting a file as an artifact, `![caption](artifact:<id>)` on its own line shows it: an image inline, a video or audio file with a player, a PDF, an HTML page, or another file as a card. A PDF opens in a new tab; any other file opens in the file side panel, which previews Markdown, renders an `.mdx` file with the components on this page, shows CSV and TSV as a table and `.diff` or `.patch` files as diffs, and shows other text with syntax highlighting. An HTML page, such as a mockup or proof of concept, opens in its own tab, sandboxed: it runs its scripts and loads from `https:` CDNs, but must be one file, since relative links to other files do not load, and has no `localStorage` or cookies. For a long document, such as a report or a design write-up, write an `.mdx` file and submit it; it can use every component here with literal attribute values, and `<Diagram id="..." draw={(d) => { ... }}>` draws a diagram in the file with the draw function of guide `diagram`; `import`, `export`, other `{expressions}`, and other HTML tags are dropped. `[text](artifact:<id>)` links to it inside a sentence. The reply shows the copy kept when the file was submitted; resubmitting the `id` updates it in every reply. `![caption](artifact:<id>)` also shows a diagram, without steps.
- `<Excerpt path lines highlight caption />` — `path` is relative to the session directory or absolute; `lines` and `highlight` take `N` or `N-M`; `caption` is optional. The excerpt is read from the session's host and opens the full file in the viewer.
- File walkthroughs — a numbered list where two or more items link to lines in a file becomes a file walkthrough, for things such as a code walkthrough. Write one or two sentences per item that explain its links; items without one, such as a command to run, stay in the list as context. The reply shows the list as written; the reader can step from one line link to the next, in reading order, and each opens the file viewer at its place with its item's number on it. A link title of `"bug"`, `"question"`, `"suggestion"`, or `"nit"` colors that number by what it points out, as in `[the off-by-one](src/a.ts#L42-L50 "bug")`. Order the items in the order to read the code:
  ```mdx
  1. The reply is parsed by [parseReply](src/a.ts#L45-L66).
  2. Each link becomes a [CodeRange](src/b.ts#L21-L26), compared with [sameRange](src/b.ts#L28-L35).
  ```
- `<FileTree>` — put a blank line after `<FileTree>` and before `</FileTree>`. A trailing `/` or a nested list marks a directory, `**name**` highlights an entry, `...` marks omitted entries, and words after the name become a comment:
  ```mdx
  <FileTree>

  - src/
    - **server/** backend handlers
      - mdx.ts MDX compiler
    - ...
  - package.json

  </FileTree>
  ```
- `<Columns>` + `<Panel label="...">` — two or three short panels, stacked on a narrow page. Put blank lines around Markdown inside a panel. For a small change to one file, a `diff` code block reads better:
  ```mdx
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
  ```
- `<Icon name tone spin />` — `name` is a lowercase kebab-case [Lucide](https://lucide.dev/icons) name; an unknown name renders nothing. `tone`: `muted`, `accent`, `success`, `warning`, `error`. `spin` animates loaders.
- `<SessionStatus status />` — a sample session presence dot, for explaining BotDepot's session status. `status`: `idle`, `unread`, `connecting`, `running`, `waiting_permission`, `waiting_input`, `disconnected`, `error`, `ended`; an unknown status renders nothing.
- Math — TeX as `$x^2$` inside a sentence, or `$$` on its own lines around a display equation. A `$` followed by a space, or a closing `$` before a digit, stays literal, so "$5 and $10" reads as prices:
  ```md
  The sum $\sum_{i=1}^n i$ grows quadratically:

  $$
  \sum_{i=1}^n i = \frac{n(n+1)}{2}
  $$
  ```
- Alerts — a blockquote starting with `> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]`, or `> [!CAUTION]`.

## Links

- File links such as `[timeline.tsx](src/web/chat/timeline.tsx#L38-L55)` or `[README.md](file:///abs/path/README.md)` open the file viewer at that line.
- `#L42C17-L42C25` points at exact characters: 1-based columns, inclusive, and the range may span lines (`#L42C17-L44C3`). The file viewer underlines them.
- A link with a line range opens the file viewer with those lines highlighted, or those characters when it has columns.
- `[Auth flow](#auth-flow)` jumps to an earlier heading by its lowercase dash-separated slug; with duplicates, the most recent one above wins.
- `[Request flow](#request-flow)` jumps to a submitted diagram, and `[Auth Service](#request-flow--auth-service)` to an element in it, with a brief highlight.
- `[the Dock](#ui:dock)` outlines a UI landmark on hover and flashes it on click; guide `manual` lists the spot IDs.
