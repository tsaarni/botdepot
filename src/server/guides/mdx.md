---
title: MDX Response Components
summary: Syntax details for MDX components, file links, and in-session links in replies.
---

# MDX in BotDepot

Replies render as GitHub Flavored Markdown plus the MDX components below. Keep generics such as `Vec<T>` inside backticks.

## Components

- `<Diagram id="..." />` — on its own line with blank lines around it. Steps, `build`, and `caption` are in guide `diagram`.
- `<Excerpt path lines highlight caption />` — `path` is relative to the session directory or absolute; `lines` and `highlight` take `N` or `N-M`; `caption` is optional. The excerpt is read from the session's host and opens the full file in the viewer.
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
- Math — TeX as `$x^2$` inside a sentence, or `$$` on its own lines around a display equation. A `$` followed by a space, or a closing `$` before a digit, stays literal, so "$5 and $10" reads as prices:
  ```md
  The sum $\sum_{i=1}^n i$ grows quadratically:

  $$
  \sum_{i=1}^n i = \frac{n(n+1)}{2}
  $$
  ```
- Alerts — a blockquote starting with `> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]`, or `> [!CAUTION]`.

## Links

- File links such as `[timeline.tsx](src/web/chat/timeline.tsx#L38-L55)` or `[DESIGN.md](file:///abs/path/DESIGN.md)` open the file viewer at that line.
- `[Auth flow](#auth-flow)` jumps to an earlier heading by its lowercase dash-separated slug; with duplicates, the most recent one above wins.
- `[Request flow](#request-flow)` jumps to a submitted diagram, and `[Auth Service](#request-flow--auth-service)` to an element in it, with a brief highlight.
- `[the Dock](#ui:dock)` outlines a UI landmark on hover and flashes it on click; guide `manual` lists the spot IDs.
