---
title: Diagram Sequences
summary: `d.sequence`: messages between participants over time, with replies, async messages, notes, and alt/opt/loop/par fragments.
---

# Sequences

`d.sequence(participants, entries, options?)` draws messages over time. Examples are the body of `(d) => { ... }`; shapes, ids, and steps work as in the `diagram` guide.

```js
const you = d.actor("Reader")
const api = d.box("API")
const db = d.cylinder("Database")
d.sequence([you, api, db], [
  { from: you, to: api, label: "GET /item" },
  { from: api, to: db, label: "query" },
  { from: db, to: api, label: "rows", reply: true },
  { fragment: "alt", title: "found", messages: [
    { from: api, to: you, label: "200 OK", reply: true },
  ], else: [{ title: "missing", messages: [
    { from: api, to: you, label: "404", reply: true },
  ] }] },
  { note: "Logged for audit", over: api },
])
```

```js
const app = d.box("App")
const queue = d.queue("Queue")
const worker = d.box("Worker")
d.sequence([app, queue, worker], [
  { from: app, to: queue, label: "enqueue", async: true },
  { fragment: "loop", title: "until empty", id: "drain", messages: [
    { from: worker, to: queue, label: "poll" },
    { from: queue, to: worker, label: "job", reply: true },
    { from: worker, to: worker, label: "run" },
  ] },
], { numbered: true, gap: 64 })
```

| Entry | Meaning |
|---|---|
| `{ from, to, label, reply?, async?, dashed?, id?, role?, category?, stepOnly? }` | A message; id from its label (`get-item`, `get-item-2`) |
| `{ note, over, ... }` | A note over one participant, or `over: [a, b]` spanning two |
| `{ fragment, title?, messages, else?, ... }` | `alt`, `opt`, `loop`, `par`, or another operator around messages; id from operator and title (`loop-until-empty`) |
| `{ title?, messages }` | One branch in `else`; `alt` + `else` shows exclusive branches |

- A call opens an activation bar on the receiver, and its reply closes it; a call with no reply gets a short bar. Senders that only send keep a plain lifeline.
- A reply goes from the callee back to a caller whose call is still open: dashed, open head. `async` sends without waiting: open head, no bar. At most one of the two; `dashed` overrides the line.
- A message to its sender draws a loop with its own bar. A fragment grows to cover what it holds; each `else` branch may reply to the same call.
- `stepOnly` message: shown with its bar only in its steps. `stepOnly` fragment: only its frame; its messages need their own `stepOnly`. Focusing a fragment focuses its messages.

Options: `gap` between participants (40), `rowHeight` per message (44), `numbered`, `id` (`sequence-1`). Participants are ordinary shapes in a row, time runs down. `d.sequence` returns a column you can place; its participant row is `<id>-participants`, lifelines `<participant>-lifeline`, bars `<participant>-active-1`; steps leave lifelines and bars out. Keep each label shorter than the space between its lifelines, or widen `gap`.
