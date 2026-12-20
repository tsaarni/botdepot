---
title: Drawing Diagrams
summary: Write a diagram or chart as one JSON document (nodes, a text grid for layout, `a -> b: label` edges, charts of series over x, optional steps), submit it, and embed it with <Diagram id />.
---

# Diagrams

A diagram is one JSON object. BotDepot measures text, sizes shapes, places them on your grid, routes edges around shapes, widens gaps for edge labels, and reports problems with the fix.

```json
{
  "nodes": {
    "client": "Client",
    "api": {"box": "Orders API", "sub": "Go"},
    "cache": {"cylinder": "Cache"},
    "db": {"cylinder": "Database"}
  },
  "grid": ["client api cache", ". . db"],
  "edges": ["client -> api: request", "api -> cache: lookup", "cache -> db: miss"],
  "set": {"api": {"role": "accent"}, "cache->db": {"role": "warning"}},
  "same": true
}
```

| Key | Meaning |
|---|---|
| `nodes` | Id to node. A string is a box with that label; an object names its kind by key (`{"cylinder": "Cache"}`) |
| `grid` | Layout rows. Cells are ids separated by spaces, `.` is empty; an id repeated in adjacent cells spans them |
| `edges` | `"from -> to: label"` strings |
| `set` | Id, or ids separated by spaces, to options. Styles anything, including derived elements |
| `same` | `true`: the shapes in this grid get the largest size; `"width"` or `"height"` for one axis. Notes, text, actors, and dots keep their own |
| `gap` | `[across, down]`, default `[88, 48]`. Gaps grow to fit edge labels |
| `align` | `"start"`, `"center"` (default), `"end"`: cells in their row |
| `steps` | A walkthrough: `[{"focus": "api db", "text": "..."}]`. See Steps |
| `build` | `true`: the figure grows with the steps. See Steps |

Ids are the keys you write: lowercase letters, digits, `_`, `-`. Steps focus them: `"focus": "api cache->db"`.

## Workflow

1. Submit the diagram with an `id` and its JSON `source`.
2. Fix every error and warning in `diagnostics` and resubmit with the same `id`; a broken revision never replaces a working one. A message states the fix; apply it as given.
3. Put the reference on its own line in the reply, with an optional `caption` attribute (one sentence on what the figure shows): `<Diagram id="checkout-flow" caption="..." />`.

The `id` is the figure's title, shown above it: unique in the session, in short lowercase words with dashes (`checkout-flow` shows as "Checkout flow"). Name the figure by it in prose. The user refers to a figure or one of its elements by these ids. To change a figure later, resubmit its `id`: it updates in every reply that shows it, so avoid placing its reference again. A new figure needs a new `id`.

## Nodes

`box`, `cylinder` (database, cache), `queue`, `doc`, `io` (flow input/output), `actor` (person), `note`, `decision` (two or three words, `"Valid?"`), `text` (no outline), `start`, `end` (flow dots, label optional: `{"start": ""}`).

Options on a node object or in `set`: `sub` (second line), `icon` (Lucide name: left of a box's label; above a `text` label, no outline), `role` (`accent` once per figure, `warning`, `muted`, `external`), `category` (colored, named in a legend, at most four), `width`, `height`, `mono`, `replicas` (2-4 stacked), `labelSide` (dots: `right`, `left`, `top`, `bottom`), `stepOnly` (shown only in steps that focus it).

`\n` breaks a line. Labels wrap at 220 units (320 for `note` and `text`). Keep labels two or three words; details in `sub`.

Any text can hold markdown links, `[label](target)`: the label shows underlined in the accent color, and opens the target when the SVG is viewed in a browser. A target is an `https:`, `http:`, or `mailto:` URL, or a relative path; any other is drawn as plain text, with a warning. A link's label never wraps, and ids use only the label: `"[Auth](docs/auth.md)"` is `auth`.

## Groups

A node `{"group": [rows]}` is a nested grid, placed as one cell. With `title` it draws an enclosure, such as a process or network. Groups take `gap`, `align`, `same`, `title`, `role`, `category`, and `frame` (a UML-style tab such as `"loop"` instead of an enclosure). Focusing a group focuses everything in it.

```json
{
  "nodes": {
    "browser": {"actor": "Browser"},
    "web": {"group": ["api worker", "db db"], "title": "Backend"},
    "api": "API", "worker": "Worker", "db": {"cylinder": "Postgres"}
  },
  "grid": ["browser web"],
  "edges": ["browser -> api", "api -> worker: enqueue", "api, worker -> db"]
}
```

## Edges

`from ARROW to[: label]`. Line: `-` solid, `.` dashed. Head: `>` filled, `>>` open; the same on the left (`<`, `<<`) points back. No head is a line.

| Arrow | Use |
|---|---|
| `->` | Call, flow |
| `->>` | Async send |
| `..>>` | Reply, return |
| `..>` | Optional or weak flow |
| `<->` | Two-way |
| `--`, `..` | Line |

- `a, b -> c` and `a -> b, c` fan in and out; `a -> b -> c` chains (no label). `b <- a` is `a -> b`.
- Id: `from->to`, then `from->to-2` for a repeat. Members use dots: `orders.user_id -> users.id`.
- Routing is automatic: straight when clear, else right angles through the gaps between cells. Opposite edges between two nodes curve apart; `a -> a` loops.
- Edge options in `set`: `route` (`"straight"`, `"hv"`, `"vh"`), `bend` (units, curves left of travel), `loop` (side), `exit`, `enter` (sides), `role`, `category`, `stepOnly`.

## Sequences

```json
{
  "nodes": {
    "you": {"actor": "Reader"}, "api": "API", "db": {"cylinder": "Database"},
    "seq": {"sequence": ["you", "api", "db"], "do": [
      "you -> api: GET /item",
      "api -> db: query",
      "db ..>> api: rows",
      {"alt": {"found": ["api ..>> you: 200 OK"], "missing": ["api ..>> you: 404"]}},
      "note api: Logged for audit"
    ]}
  },
  "grid": ["seq"]
}
```

- `->` is a call and opens an activation bar on the receiver; `..>>` replies and closes it; `->>` sends without waiting. `a -> a: label` is a self call.
- Fragments: `{"alt": {"title": [...], "title 2": [...]}}`, `{"loop": {"until empty": [...]}}`, `{"opt": [...]}` without a title. Any operator works.
- `"note api: text"`, or `"note api, db: text"` over two.
- Options: `numbered`, `gap` (between participants, 40), `rowHeight` (44).
- Ids: a message's id is its label slug (`get-item`, then `get-item-2`); a fragment `alt-found` (its first branch's title; it focuses the whole fragment), each later branch `alt-missing`, or `opt` without a title; a note `note-logged-for-audit`; lifelines `<participant>-lifeline`.

## Timelines

```json
{
  "nodes": {
    "w1": {"lane": "Worker 1"}, "w2": {"lane": "Worker 2"}, "mu": {"lane": "mutex", "icon": "lock"},
    "t": {"timeline": ["w1", "w2", "mu"], "do": [
      "w1 0-3: critical section", "w1 3-6: write response",
      "w2 0-1: parse", "w2 1-3 waiting: wait mutex", "w2 3-5: critical section",
      "mu 0-3: held by W1", "mu 3-5: held by W2",
      "w1@3 -> w2@3: unlock"
    ], "unit": "ms"}
  },
  "grid": ["t"]
}
```

- Span: `"lane from-to[ state]: label"`; state `running` (default, solid), `ready` (dotted), `waiting` (hatched).
- Value: `"lane from-to = text"`, a band with the value in monospace (what a variable holds).
- Event: `"lane @at: label"`, a dot. Its label goes above, or below when a flow comes from above; `labelSide` in `set` overrides.
- Flow: `"lane@time -> lane@time[: label]"` names a moment on each lane and meets the span, value, or event there. Any arrow works: `..>` for a read.
- Group lanes under headings: `"timeline": {"Requests": ["ra", "rb"], "Cores": ["c1", "c2"]}`.
- Options: `scale` (units per time unit), `step` (tick spacing), `unit`, `laneHeight`.
- Ids: an entry's id is its lane and label slug (`w2-wait-mutex`); a value's its lane and value (`n-0`); a flow joins its entries' ids (`w1-critical-section->w2-critical-section`).

## Trees

```json
{
  "nodes": {
    "org": {"tree": {"CTO": {"Platform": ["Build", "Runtime"], "Product": ["Web", "Mobile"], "Security": []}}}
  },
  "grid": ["org"]
}
```

- An object maps a node to its children; an array lists leaves. A name that is not in `nodes` becomes a box with that label, its id the label's slug (`build`).
- `"yes: Check proxy"` labels the line to that child. A name in `nodes` uses that node, so kinds can mix; style a line by its id in `set`:

```json
{
  "nodes": {
    "q1": {"decision": "5xx?"}, "q2": {"decision": "Upstream up?"},
    "t": {"tree": {"q1": {"yes: q2": ["yes: Check proxy", "no: Restart"], "no: Check client": []}}}
  },
  "grid": ["t"],
  "set": {"q1->check-client": {"dashed": true}, "restart": {"role": "warning"}}
}
```
- Options: `layout` (`down`, `right`, `both`, `indent`), `gap` (24), `levelGap` (48), `shape` (kind of the named nodes, such as `"text"`), `mono`, `edge` (arrow for every line, default `--`; `<-` puts the head at the parent).
- Line ids: `parent->child`.

## Records

```json
{
  "nodes": {
    "orders": {"record": ["id | uuid | PK", "user_id | uuid | FK", "total | numeric"], "header": "column | type | key", "mono": true},
    "users": {"record": ["id | uuid | PK", "email | text"], "header": "column | type | key", "mono": true}
  },
  "grid": ["orders users"],
  "align": "start",
  "edges": ["orders.user_id -> users.id"]
}
```

- A record's title is its id unless `title` says otherwise. Rows are strings; ` | ` separates columns. A row's id is its first column's slug: `orders.user_id`.
- Bit fields: `"columns": 32` and fields `"label:bits"`, one row per string with ` | ` between fields: `["Source port:16 | Destination port:16", "Sequence number:32"]`. A field fits the rest of its row or covers whole rows.
- `ruler`: `{"top": {"every": 8}, "left": {"step": 4}}`; `"from": "msb"` numbers bits from the left down.
- Arrays: `"columns": 8` and slots as fields: `["0 | 1 | 2 | 3 | 4 | 5 | 6 | 7"]`.
- Style a row or field with `set`: `{"orders.user_id": {"role": "accent"}, "tcp.flags": {"pin": 1}}`. `pin` puts a numbered badge on an inner field for a note to refer to.

## Marked text

```json
{"req": {"text": "GET /users/42 HTTP/1.1\nHost: api.example.com", "mono": true, "marks": {"path": "/users/42", "host": {"lines": 2}}}}
```

A mark is a substring that occurs once, or `{"lines": n}` / `{"lines": [from, to]}` (from 1). Its id is `req.path`; style it with `set`.

## Charts

A chart plots numbers over a shared x axis: metrics over time, a benchmark run, versions compared. Use one when the point is in the values; a diagram when it is in the structure.

```json
{
  "nodes": {
    "run": {
      "chart": [
        {"title": "CPU", "unit": "cores", "series": {
          "v1.33": [0.2, 1.1, 1.2, 1.1, 0.6, 0.7, 0.6],
          "v1.34": [0.2, 0.8, 0.9, 0.8, 0.5, null, 0.5]
        }},
        {"title": "Memory", "unit": "MiB", "thresholds": {"limit": 150}, "series": {
          "v1.33": [60, 110, 135, 140, 142, 141, 142],
          "v1.34": [58, 95, 112, 118, 120, 119, 120]
        }}
      ],
      "x": {"from": 0, "to": 60, "every": 10}, "xUnit": "s",
      "marks": {"config updates": [0, 30], "endpoint churn": [30, 60], "cert rotation": 40}
    }
  },
  "grid": ["run"],
  "set": {"run.v1-34": {"role": "accent"}}
}
```

- `chart`: one panel, or an array of panels stacked over the same x. A panel holds `series` (name to values), and optionally `title`, `unit`, `thresholds`, `height`, `as` for all its series, `stack`, and `zero` (`true` starts the y axis at zero; areas and bars always do).
- Beside `chart`, never inside it: `x`, the x values, one per value of every series. An array of numbers, times (`"14:05"`, `"2026-01-31T14:05Z"`), or names such as releases or scenarios; or a range `{"from": 0, "to": 300, "every": 5}`, where times take `"every": "30s"`, `"5m"`, `"1h"`, or `"1d"`. `xUnit` names the unit of number x values.
- A series is an array of numbers, `null` for a gap (the line breaks there), or an object: `{"y": [...], "as": "bar"}`. `as` is `line` (the default over numbers and times), `step` (counters, states), `area`, or `bar` (the default over names). `{"from": [...], "to": [...]}` is a band, such as p5 to p95 under the median.
- `"stack": true` stacks a panel's areas and bars, to show what a total is made of; its series are areas unless they say otherwise (bars over names). The hover shows each part's own value.

```json
{
  "nodes": {
    "build": {
      "chart": {"title": "CI build", "unit": "s", "stack": true, "series": {
        "compile": [42, 44, 38, 36], "link": [18, 19, 17, 12], "test": [31, 30, 32, 29]
      }},
      "x": ["v1.31", "v1.32", "v1.33", "v1.34"],
      "marks": {"new linker": "v1.34"}
    }
  },
  "grid": ["build"]
}
```

- Data from a file: `data` names a table, and `x` and each series name its columns, as do a band's `from` and `to` and an object's `y`; columns the chart does not name are left out. A table is CSV or TSV with a header row, a JSON array of records, or JSON Lines, up to 50,000 rows and 10 MB; empty cells and `NaN` are gaps. In a reply, `data` is `"artifact:<id>"` of a file submitted as an artifact, under an id other than the chart's; in an `.mdx` file, also a path relative to it. A panel or series may name its own `data`, such as a second run, up to 8 tables: rows join on `x`, with gaps where a table has no row. A chart shows its data as it was when the chart was submitted; submit the chart again after changing the data.
- The x column is written like `x`: times as ISO text (`2026-01-31T14:05:00Z`, `2026-01-31 14:05`), not Unix seconds. Its values increase, each once: sort the rows, and aggregate raw events, such as log lines, into one row per second or minute first. Long series are thinned for drawing, keeping their peaks; past 200 bars, aggregate first.

```json
{
  "nodes": {
    "run": {
      "chart": [
        {"title": "Latency", "unit": "ms", "series": {"p50": "p50_ms", "p99": "p99_ms"}},
        {"title": "CPU", "unit": "cores", "series": {
          "v1.33": {"data": "artifact:run-old", "y": "cpu_cores"},
          "v1.34": "cpu_cores"
        }}
      ],
      "data": "artifact:run-new",
      "x": "elapsed_s", "xUnit": "s"
    }
  },
  "grid": ["run"]
}
```

- Marks map a label to where it goes. The chart's `marks` mark x, written as `x` writes it: an event `{"deploy": "14:50"}` draws a line across every panel (over names, just before that one: "from here on"), and a range `{"rollout": ["14:40", "14:55"]}` shades the span under a labeled strip. A panel's `thresholds` mark a value, `{"SLO": 250}`, in the warning color, labeled with the value and unit ("SLO 250 ms"), so leave the number out of the name. A range's label may reach past a short range; keep labels short enough not to overlap.
- Colors: in each panel, series without a style take four colors in order, avoiding those that look like the accent or a threshold; a series in several panels keeps its color. Accent the series the text is about and the others in its panel turn grey, as do lone series in other panels, which reads better than four colors; `category` names a color shared with a legend, such as for ranges of the same kind.
- A panel with several series names them in a legend beside its title, which wraps onto more rows; keep names short (`v1.34`, `p99`). Past six series with an accent among them, the legend names the colored ones and counts the rest ("19 others"); the hover still names each.
- Ids: the chart id, a dot, and the slug of a series name or mark label: `run.v1-34`, `run.config-updates`, `run.limit`. A series keeps its id in every panel. In `set`, a series takes `role`, `category`, `dashed`; a mark takes `role` and `category`.
- Steps: focusing a range fades the plot outside it while the series stay, so a walkthrough can go phase by phase. Focusing a series fades the other series.
- Options: `width` (860, the whole chart), and a panel's `height` (200 alone, 120 stacked).
- The reader sees each value under the pointer, so round values to the digits that matter: data points cost tokens and add nothing past what the chart can show.

## Checks

The compiler reports each problem with the change that fixes it: an unknown id with the nearest match, an edge crossing that a swap in a grid row removes, a figure wider than 926 units, an edge running along an enclosure's outline, a label that does not fit its span. Fix every one and resubmit.

## Steps

Use steps when the text would say "first … then … finally". Skip them for four elements or fewer, or a structure with no order. Steps are part of the JSON, so the compiler checks them; the reader steps through them under the figure.

```json
{
  "nodes": {"client": {"actor": "Client"}, "api": "API", "db": {"cylinder": "Postgres"}},
  "grid": ["client api db"],
  "edges": ["client -> api: request", "api -> db: query"],
  "steps": [
    {"focus": "client api", "text": "The client sends a request to the API."},
    {"focus": "api db", "text": "The API reads the row from `orders`."}
  ],
  "build": true
}
```

- `text`: one or two sentences, inline Markdown (links, `code`). Focused elements stay, the rest fade.
- `focus`: ids separated by spaces. Focusing both ends of an edge focuses the edge; name the edge when only it is meant, and for `stepOnly` edges.
- Focusing a group focuses all it holds.
- No `focus`: the whole figure.
- `stepOnly` elements (callouts, a note that changes between steps) show only in their steps. Never mark the main shapes stepOnly: outside the steps the figure would be empty. Use `build` to reveal them.
- `build` grows the figure: each element is hidden until a step focuses it and stays visible after, and an edge is hidden while an end is; a step without `focus` reveals nothing. Under `build`, focus both ends of the edge a step talks about.

Start with the whole cast, revisit an element when the story returns to it, and say what the drawing cannot: the reason or the consequence.

## Pictures

A submitted diagram can be saved as a file in the workspace, such as for a README: SVG (sharp and small) or PNG, by the file's extension, in the light (default) or dark theme, optionally at a width in pixels that the height follows. The picture shows the diagram before any step. A failed later revision saves the last good one. For GitHub, save both themes and let the reader's color scheme pick:

```html
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/checkout-flow-dark.svg">
  <img alt="Checkout flow" src="docs/checkout-flow-light.svg">
</picture>
```

## Checklist

- Under 926 units wide, the most a chat shows at full size: stack wide rows into more grid rows.
- No diagnostics.
- At most one `accent`, on the element the text is about.
- Labels of two or three words.
