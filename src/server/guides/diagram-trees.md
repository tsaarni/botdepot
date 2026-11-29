---
title: Diagram Trees
summary: `d.tree`: org charts, class hierarchies, mind maps, decision trees, and file trees in down, right, both, and indent layouts.
---

# Trees

`d.tree(root, children, options?)` lays out a hierarchy. Examples are the body of `(d) => { ... }`; shapes, ids, and steps work as in the `diagram` guide. A child is a shape (leaf), `[shape, children]`, or `{ node, edge, children? }` when its line needs a label or style.

```js
const cto = d.box("CTO", { sub: "Ada" })
d.tree(cto, [
  [d.box("Platform"), [d.box("Build"), d.box("Runtime")]],
  [d.box("Product"), [d.box("Web"), d.box("Mobile"), d.box("Growth")]],
  d.box("Security"),
])
```

```js
const error = d.box("Error", { mono: true })
d.tree(error, [
  [d.box("IOError", { mono: true }), [d.box("FileNotFound", { mono: true }), d.box("Timeout", { mono: true })]],
  d.box("ParseError", { mono: true }),
  d.box("AuthError", { mono: true, role: "accent" }),
], { layout: "right", edge: { tail: "filled" } })
```

```js
const q = (text) => d.decision(text)
d.tree(q("Status 5xx?"), [
  { node: q("Upstream up?"), edge: "yes", children: [
    { node: d.box("Check proxy"), edge: "yes" },
    { node: d.box("Restart upstream", { role: "warning" }), edge: "no" },
  ] },
  { node: d.box("Check client"), edge: { label: "no", dashed: true } },
])
```

```js
const t = (name) => d.text(name, { mono: true })
d.tree(t("src/"), [
  [t("diagram/"), [t("builder.ts"), t("tree.ts")]],
  [t("web/"), [t("index.ts")]],
  t("README.md"),
], { layout: "indent", gap: 10 })
```

| `layout` | Use |
|---|---|
| `down` (default) | Org chart. Each parent is centered over its subtrees, so a wide branch moves its parent, not its siblings |
| `right` | Class hierarchy. Siblings line up on their left sides; the parent is centered on its subtrees |
| `both` | Mind map. The root's children alternate right and left, first right; order them so both sides are about equally tall |
| `indent` | File tree inside a diagram (in prose use `<FileTree>`). Levels indent 32 units; `gap` sets row spacing |

Options: `layout`, `gap` between siblings (24), `levelGap` parent to children (48; `indent` uses `gap`), `edge` for every line (`{ head?, tail?, dashed?, role?, category?, stepOnly? }`), `id` (default `<root>-tree`).

- Lines have no arrowheads unless `edge` sets one. They run parent to child, so `tail` puts the head at the parent (UML inheritance). Lines from one parent share a trunk.
- A child's `edge` is a label or `d.arrow` options without `id` and `route`, applied over the tree's `edge`. An object child without `edge` is reported. The label sits on the last piece of the line; in `right` and `both` give it room with `levelGap: 72` or more; in `indent` put the words in the child.
- Each subtree with children is a row or column with id `<root>-tree` (`platform-tree`, `platform-2-tree`); focusing it focuses the branch and its lines. `d.tree` returns the outermost, which you can place. The root's children group is `<root>-children`, or `-left` / `-right` in `both`. A line's id is `parent->child`.
- The tree owns its shapes' positions; do not also put them in a row, column, or `place`.
