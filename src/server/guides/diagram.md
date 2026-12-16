---
title: Drawing Diagrams
summary: Author diagrams as `(d) => { ... }`, submit them, and embed <Diagram id /> with <Step> walkthroughs. Read first; sequences, timelines, structures, and trees have their own guides.
---

# Drawing Diagrams

A diagram is a program `(d) => { ... }`. You choose the composition (rows, placement, routes); the server measures text, sizes and places shapes, attaches edges, and reports problems. It never moves a node or reroutes an edge itself.

Other guides: `diagram-sequences` (messages over time), `diagram-timelines` (what runs at once and what waits: threads, locks, scheduling), `diagram-structures` (tables, types, headers, registers, arrays, marked text), `diagram-trees` (org charts, class trees, mind maps, decision trees). A directory listing is `<FileTree>` (guide `mdx`).

## Workflow

1. Submit the diagram with an `id`, its `source`, and an optional `caption` (one sentence on what the figure shows). `source` uses only `d` and what it defines, runs within 1 second, and makes at most 2000 elements.
2. Fix every error and warning in `diagnostics` (overlap, crossing, crowded label, unknown icon) and resubmit with the same `id`; a broken revision never replaces a working one. A message states the fix with its numbers, such as how far to move a shape, a `viaX` or `viaY` route, or how many units to cut; apply it as given.
3. Put the reference on its own line in the reply.

The `id` is the figure's title, shown above it: unique in the session, in short lowercase words with dashes (`checkout-flow` shows as "Checkout flow"). Name the figure by it in prose. The user refers to a figure or one of its elements by these ids. To change a figure later, resubmit its `id`: it updates in every reply that shows it, so avoid placing its reference again. A new figure needs a new `id`.

```js
(d) => {
  const client = d.box("Client")
  const api = d.box("Orders API", { role: "accent" }) // id "orders-api"
  const cache = d.cylinder("Cache")
  const db = d.cylinder("Database")
  d.equalSize([client, api, cache, db])
  d.row([client, api, cache])
  d.place(db, { below: cache })
  d.arrow(client, api, "request")
  d.arrow(api, cache, "lookup") // id "orders-api->cache"
  d.arrow(cache, db, { id: "miss", label: "miss" })
}
```

```mdx
<Diagram id="cached-read" build>
  <Step focus="client orders-api">The client sends a request to the API.</Step>
  <Step focus="cache orders-api->cache">The API looks in the cache.</Step>
  <Step focus="database miss">On a miss, the cache reads the database.</Step>
</Diagram>
```

## Forms

- **Components:** peers in a `row` with `equalSize`; `enclose` names a process, machine, or network.
- **Flow:** main path down a `column` (`gap: 40`) from `start` to `end`; a branch `place`d `rightOf` its `decision`.
- **Pipeline:** `io` where data enters or leaves, `queue` between steps, `cylinder` for stored data, `doc` for the output.
- **State machine:** boxes in a `row` (`gap: 160`); opposite transitions take the same `route: { bend: 32 }`; `d.arrow(a, a, { route: { loop: "top" } })` loops.
- **Layout or size:** boxes with fixed `width`/`height`, gaps matching the thing drawn.

## Shapes

`d.box(label, opts?)`: component, service, step. `cylinder`: database, cache. `queue`: queue, topic, stream. `doc`: document, report, file. `io`: flow input or output. `actor`: person or outside system. `note`: remark with a folded corner. `decision`: diamond that grows fast, so ask in two or three words (`"Valid?"`) and explain in prose. `text`: no outline, such as a heading over a group; an edge through it counts as crossing a shape. `d.icon(name, label, opts?)`: Lucide icon above its label, no outline, so the icon shows role and category. `d.start(label?, opts?)` / `d.end(...)`: flow dots. `d.record(cells, opts?)`: see `diagram-structures`.

| Option | On | Meaning |
|---|---|---|
| `id` | all | See Ids |
| `sub` | all | Second, smaller line |
| `role` | all | `accent` (the one key element, once per figure), `warning` (failure or risk, badge), `muted`, `external` (dashed), `default` |
| `category` | all | See Categories |
| `stepOnly` | all | Shown only in steps that focus it |
| `width`, `height`, `minWidth`, `minHeight` | not dots | Fixed or least size; text wraps at a fixed width |
| `mono` | not dots | Monospace |
| `replicas` | `box`, `doc` | Stack of 2–4 (pods, shards), each adding 5 units; for more, say so in the label |
| `icon` | `box` | Lucide icon left of the label |
| `labelSide` | dots | `right` (default), `left`, `top`, `bottom`; pick a side no edge leaves |

Icons are Lucide names (`"user"`, `"server"`, `"database"`); an unknown one is reported with close matches. `\n` breaks a line. Labels wrap at 220 units (320 in `note`, `text`, and dot labels); `mono` text and edge labels wrap only at a fixed `width`, and `mono` keeps leading spaces, so indent code with them; a tab is one space. Keep labels to two or three words, details in `sub`; use ASCII such as `->`.

## Ids

An element's id is its `id` option, or else its label in lowercase with letters, digits, and `_` kept and every other run one `-`: `"Auth service"` → `auth-service`, `"GET /items"` → `get-items`. Variable names play no part.

- Edge: its ends' ids joined by `->`, as `orders-api->cache`.
- Record cell or text mark: parent id, `.`, own id, as `users.team_id`.
- Without text: call name and count, as `row-1`, `start-1`, `enclosure-1`, `frame-1`, `timeline-1`. Enclosure titles and category names slug like labels.
- Repeats: `box`, `box-2`.

Set `id` when the derived one is long or unclear, or when two edges join the same shapes.

## Layout

Each shape has exactly one position owner: a grid, row, column, or `place`. Statement order does not matter. Grids, rows, and columns are elements that nest and can be placed.

| Call | Meaning |
|---|---|
| `d.row([a, b], { gap?, align? })` | Left to right; gap 88 |
| `d.column([a, b], { gap?, align? })` | Top to bottom; gap 64 |
| `d.grid([[a, b], [null, c]], { gap?, align? })` | Rows on shared tracks; `null` empty; `gap` may be `[col, row]` |
| `d.place(b, { below: a, gap?, align? })` | Or `above`, `leftOf`, `rightOf`, or `{ at: point, anchor? }`; exactly one |
| `d.enclose([a, b], { title?, titleCorner?, padding?, role?, category?, id? })` | Boundary around placed shapes; muted by default |
| `d.equalSize([a, b])`, `equalWidth`, `equalHeight` | Share the largest size; a smaller fixed size is reported |
| `d.frame(p1, p2, { tab?, title?, dividers?: [{ at, label? }], role?, id? })` | Titled region between two points (zone, UML fragment); owns nothing |

`gap` is between edges, not centers; negative overlaps and is reported. `align`: `start`, `center` (default), `end`, or `[h, v]` on a grid.

Use a grid, not aligned rows, when rows must line up. Columns are as wide as their widest shape, rows as tall as their tallest; rows may differ in length; a cell holds one element (nest a row or column for more). `g.gutterX(i)` / `g.gutterY(i)` is the middle of the gap after column or row `i` (rows and columns have them too): route with `{ viaX: g.gutterX(0) }` so edges turn on one line. Forking or merging edges may share a gutter; unrelated ones take offsets, as `g.gutterX(0).offset(8, 0)`.

A frame's points set its bounds: move it by moving them. Edges meet its outline, `place` and `enclose` accept it, and a step that focuses it focuses it alone (group shapes for steps with `enclose`). Enclosures, cells, and marks also follow their members or parent.

**Points:** anchors `center`, `top`, `bottom`, `left`, `right`, `topLeft`, `topRight`, `bottomLeft`, `bottomRight`; `el.port("right", 0.25)`; `p.offset(dx, dy)` (y down); `d.xy(a, b)` (x of `a`, y of `b`); `d.lerp(a, b, t)`; `[x, y]`.

## Edges

`d.arrow(from, to, label | opts)`; `d.line` is the same without a head. An end at a shape meets the outline facing the other end; an end at a point is exactly there.

| Option | Values |
|---|---|
| `route` | `"straight"` (default), `"hv"` (across, then down), `"vh"`, `{ viaX }`, `{ viaY }` (number, point, or shape), `{ via: [p1, p2] }`, `{ bend: units }`, `{ loop: side }` |
| `head` / `tail` | `"filled"`, `"open"`, `"none"`. Head defaults to filled on `arrow`; `tail: "filled"` makes it two-way |
| `dashed` | Returns and optional paths |
| `label` | String, `{ text, segment?, along?, side?, gap? }`, or a list. `segment`: leg from 0; `along`: 0–1; `side`: `top`/`bottom`/`left`/`right` |
| `id`, `role`, `category`, `stepOnly` | As on shapes |

A route with corners leaves a shape at a right angle, in line with the first `via` point when the side reaches it, else from the side's middle; the last point sets the entry. `bend` curves left of the direction of travel, so A→B and B→A with the same `bend` curve apart. `loop` is the only route of a self-edge (default `right`). A label sits mid longest leg, above a horizontal leg, right of a vertical one, outside curves.

Filled head: call or flow. Open head: reply or async. Route an edge around a node through a channel (`{ viaY: group.bottom.offset(0, 28) }`); offset parallel edges (`a.top.offset(40, 0)`) or give them the same `bend`. Keep default gaps unless a label needs room.

## Categories

Same `category`, same color, named in a legend; colors follow first use, and elements without one stay neutral. At most four per figure (a fifth gets no color). Name the difference (`"Runs in the browser"`), not the color. A category changes only the color: `accent` and `warning` keep their marks.

## Steps

Use steps when the text would say "first … then … finally". Skip them for four elements or fewer, or a structure with no order. Each `<Step>` holds one or two sentences; focused elements are highlighted, the rest fade.

- `focus`: ids separated by spaces, as plain text, never `focus={…}`. An edge brings both ends (an end at an anchor, port, or offset counts as its shape). Name the edge when only one end is meant, when an end is a computed point, and for `stepOnly` edges.
- Focusing an enclosure, grid, row, column, sequence, fragment, timeline lane or heading, tree branch, or category focuses all it holds.
- No `focus`: the whole figure.
- `stepOnly` elements (callouts, a label that changes between steps) show only in their steps and may overlap others unless one step shows both.
- `build` on `<Diagram>` hides each element until a step focuses it, and an edge while an end is hidden; a step without `focus` reveals nothing. Unfocused elements show faded: focus every shape that has an edge, leaving only edge-less shapes and enclosures as scenery.
- `caption` on `<Diagram>` overrides the submitted one; `debug` shows bounds, ids, and routes.

Start with the whole cast, revisit an element when the story returns to it, put short remarks on the drawing as `stepOnly` notes, and say what the drawing cannot: the reason or the consequence.

## Pictures

A submitted diagram can be saved as a file in the workspace, such as for a README: SVG (sharp and small) or PNG, by the file's extension, in the light (default) or dark theme, optionally at a width in pixels that the height follows. The picture shows the diagram before any step, with its legend, on the theme's background. A failed later revision saves the last good one. For GitHub, save both themes and let the reader's color scheme pick:

```html
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/checkout-flow-dark.svg">
  <img alt="Checkout flow" src="docs/checkout-flow-light.svg">
</picture>
```

## Checklist

- Under 926 units wide, the most a chat shows at full size (stack rows into columns); 600 is the minimum. Past 1028 units text shrinks below a readable size.
- No diagnostics.
- At most one `accent`, on the element the text is about.
- Labels of two or three words.
