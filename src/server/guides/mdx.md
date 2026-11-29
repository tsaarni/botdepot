---
title: MDX Response Components
summary: Available MDX components and formatting tips for rich web UI responses.
---

# MDX in BotDepot

Assistant replies are rendered as Markdown + MDX.

## Available Components
- `<Diagram id="my-diagram" />` — renders a diagram previously submitted via `draw_diagram` (or `botdepot submit diagram my-diagram`). Place it on its own line with blank lines around it.
- `<Diagram id="my-diagram" caption="Optional override" build><Step focus="a b">Walkthrough text.</Step></Diagram>` — adds interactive step-by-step highlighting (with `build`, elements appear progressively).
- `<Excerpt path="src/server/mdx.ts" lines="15-40" highlight="24-28" caption="Optional caption" />` — renders a syntax-highlighted inline file excerpt read from the attached host, with a button to open the full file in the viewer.
- `<FileTree>` — renders a directory layout from a Markdown bullet list (include a blank line after `<FileTree>` and before `</FileTree>`). Trailing `/` or a nested list marks a directory; `**name**` highlights an entry; `...` or `…` marks omitted entries; words after the name become an inline comment:
  ```mdx
  <FileTree>

  - src/
    - **server/** backend handlers
      - mdx.ts MDX compiler
    - ...
  - package.json

  </FileTree>
  ```
- `<Columns>` + `<Panel label="...">` — shows two or three panels side by side (stacked on a narrow page) for the reader to compare: an old and a new version, a client and its server. Keep panels short. For a small change to one file, a `diff` code block reads better:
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
- GitHub alerts — start a blockquote with `> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]`, or `> [!CAUTION]`.

## File Links
- Standard Markdown links to workspace or host files (e.g. `[timeline.tsx](src/web/chat/timeline.tsx#L38-L55)` or `[DESIGN.md](file:///abs/path/DESIGN.md)`) open directly in the side-by-side File Viewer scrolled to the referenced line.

## Formatting Tips
- Standard GitHub Flavored Markdown (tables, task lists, fenced code blocks) works normally.
- Keep inline code / generics like `Vec<T>` inside backticks.
