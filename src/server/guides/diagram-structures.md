---
title: Diagram Structures
summary: `d.record` and marked text: tables with foreign keys, protocol headers, registers, arrays, linked data, and highlighted code.
---

# Structures

`d.record(cells, options?)` draws cells on a grid; `marks` on `d.text` highlights spans. Examples are the body of `(d) => { ... }`; shapes, ids, and steps work as in the `diagram` guide.

## Tables

```js
const orders = d.record([
  "id\tuuid\tPK",
  ["user_id\tuuid\tFK", { role: "accent" }],
  "total\tnumeric",
], { title: "orders", header: "column\ttype\tkey", mono: true })
const users = d.record([
  "id\tuuid\tPK",
  "email\ttext",
  ["team_id\tuuid\tFK", { category: "New" }],
], { title: "users", header: "column\ttype\tkey", mono: true })
const teams = d.record(["id\tuuid\tPK", "name\ttext"], { title: "teams", header: "column\ttype\tkey", mono: true, category: "New" })
d.row([orders, users, teams], { gap: 80, align: "start" })
d.arrow(orders.member("user_id"), users.member("id"))
d.arrow(users.member("team_id"), teams.member("id"))
```

One string per row; tabs separate columns and line up with `header`. A row's id is its first column: `orders.user_id`. Edges leave and enter the rows' sides; put tables in a `row` with `align: "start"`.

## Bit fields: headers and registers

```js
const tcp = d.record([
  ["Source port", 16], ["Destination port", 16],
  ["Sequence number", 32],
  ["Acknowledgment number", 32],
  ["Off", 4], ["Rsv", 4], ["Flags", { span: 8, pin: 1, category: "Changed" }], ["Window", 16],
  ["Checksum", 16], ["Urgent pointer", 16],
  ["Options (variable length)", 32],
], { title: "TCP header", columns: 32, ruler: { top: (i) => (i % 8 ? "" : i), left: (row) => row * 4 }, id: "tcp" })
const flags = d.note("1  CWR and ECE signal congestion")
const options = d.note("Up to 40 bytes")
d.place(d.row([flags, options], { gap: 40 }), { below: tcp, gap: 40 })
d.arrow(options, tcp.member("options-variable-length"))
```

```js
d.record([
  ["Reserved", { span: 4, role: "muted" }], ["Mode", 2], ["IE", 1], ["Busy", 1],
], { title: "STATUS", columns: 8, ruler: { top: (i) => 7 - i } })
```

- `columns` is the row width in bits; `[label, span]` a field and its width. A field fits the rest of its row, or starts a row and covers whole rows (`["Source address", 128]` is four 32-bit rows); split a field that crosses a row.
- `ruler.top` labels columns, `ruler.left` rows; return `""` to skip one. Data sheets number bits from the top: `(i) => 7 - i`.
- An inner field has no free side for an arrow: `pin: 1` it and start its note with the number. Point arrows only at fields on the outline.

## Arrays and linked data

```js
const buckets = d.record(["0", "1", "2", "3", "4", "5", "6", "7"], { title: "buckets", columns: 8, mono: true })
const ant = d.record(["key: \"ant\"", "next"], { title: "entry", mono: true })
const cat = d.record(["key: \"cat\"", "next"], { title: "entry", mono: true, category: "Collision" })
const bee = d.record(["key: \"bee\"", "next"], { title: "entry", mono: true })
d.place(d.row([ant, cat, bee], { gap: 40, align: "start" }), { below: buckets, gap: 56 })
d.arrow(buckets.member("2"), ant)
d.arrow(buckets.member("6"), bee)
d.arrow(ant.member("next"), cat.member("key-cat"))
```

An array is one row of `columns` cells; a slot points from its bottom. Same-titled records get ids `entry`, `entry-2`, and their cells `entry-2.next`. Number slots by label or with `ruler: { top: (i) => i }`.

## Marked text

```js
const req = d.text("GET /users/42?fields=name HTTP/1.1\nHost: api.example.com\nAuthorization: Bearer eyJhbGciOi…", {
  mono: true,
  id: "req",
  marks: {
    path: { text: "/users/42", role: "accent" },
    host: { text: "api.example.com", category: "Picks the site" },
    auth: { lines: 3, category: "Credential" },
  },
})
const routing = d.note("Routes to a\nvirtual host")
const secret = d.note("Never logged")
d.place(routing, { rightOf: req, gap: 64, align: "start" })
d.place(secret, { below: routing, gap: 24 })
d.arrow(routing, req.member("host"))
d.arrow(secret, req.member("auth"))
```

A mark is `"substring"`, `{ text, ... }`, or `{ lines: 3 | [2, 4], ... }` (from 1), with `role`, `category`, `stepOnly`, `pin`; exactly one of `text` and `lines`. The substring must occur once; otherwise mark a longer one or the lines. Its key in `marks` is its id. `mono` text keeps line starts like code; other text is centered and wraps at 320. Break lines yourself with `\n`; a mark cannot span two lines.

## Reference

Cells: `"label"`, `["label", span]`, or `["label", { span?, id?, role?, category?, stepOnly?, pin? }]`; span is a whole number ≥ 1.

Record options: `title` (without one, give an `id`), `columns` (default 1, one cell per row), `header` (tab-separated column names), `ruler` (`{ top: (col) => label, left: (row) => label }`), and `id`, `role`, `category`, `stepOnly`, `width`, `mono`. Cells set the height. Header and ruler are not cells.

Members (cells and marks) are elements: edges attach to them, steps focus them, they take `role` and `category`. `shape.member(id)` returns one; its own id comes from its label (a cell's first tab column), a mark's key, or `id`. An edge leaves a cell from the outline side that a line toward the other end crosses first; a wide field uses its bottom. `focus="users"` focuses the record and its cells; `focus="users.team_id"` one cell.
