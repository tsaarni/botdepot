---
title: Diagram Timelines
summary: `d.lane` and `d.timeline`: what runs at once, for how long, and what waits (threads, locks, scheduling, shared values) on a time axis.
---

# Timelines

`d.timeline(lanes, entries, options?)` draws what runs at once, for how long, and what waits: threads, tasks, locks, and the values they share. Examples are the body of `(d) => { ... }`; shapes, ids, and steps work as in the `diagram` guide. Use a sequence for who calls whom; use a timeline when overlap and duration are the point.

## Lock contention

```js
const w1 = d.lane("Worker 1")
const w2 = d.lane("Worker 2")
const w3 = d.lane("Worker 3")
const mu = d.lane("mutex", { icon: "lock" })
const cs1 = { on: w1, from: 0, to: 3, label: "critical section" }
const cs2 = { on: w2, from: 3, to: 5, label: "critical section" }
const cs3 = { on: w3, from: 5, to: 7, label: "critical section" }
d.timeline([w1, w2, w3, mu], [
  cs1, { on: w1, from: 3, to: 6, label: "write response" },
  { on: w2, from: 0, to: 1, label: "parse" },
  { on: w2, from: 1, to: 3, label: "wait mutex", state: "waiting" }, cs2,
  { on: w3, from: 2, to: 5, label: "wait mutex", state: "waiting" }, cs3,
  { on: mu, from: 0, to: 3, label: "held by W1" },
  { on: mu, from: 3, to: 5, label: "held by W2" },
  { on: mu, from: 5, to: 7, label: "held by W3" },
  { from: cs1, to: cs2, label: "unlock -> wake", id: "wake-w2" },
  { from: cs2, to: cs3, label: "unlock -> wake", id: "wake-w3" },
])
```

```mdx
<Step focus="worker-2-wait-mutex mutex-held-by-w1">Worker 2 asks for the mutex at 1, but Worker 1 holds it.</Step>
<Step focus="wake-w2">Worker 1's unlock at 3 wakes Worker 2, which enters its critical section.</Step>
<Step focus="worker-3">Worker 3 waits longest: it queues behind both.</Step>
```

- Lanes stack top to bottom; time runs right. Each lane is a `d.lane`: a bold label with an optional `icon`.
- A span `{ on, from, to, label }` is a stretch of time on its lane. `state` draws what the lane does then: `running` (the default) is a solid bar, `ready` a dotted outline, `waiting` a hatched bar.
- A flow `{ from, to }` names two entries of the list: it leaves a span at its end and enters a span at its start. Define the entries as constants so both lists can name them.
- A lane's id comes from its label; an entry's id is its lane's id and its own label: `worker-2-wait-mutex`. A step that focuses a lane focuses everything on it.

## A lost update

```js
const a = d.lane("Thread A")
const n = d.lane("counter", { icon: "variable" })
const b = d.lane("Thread B")
const v0 = { on: n, from: 0, to: 3, value: "0" }
const v1 = { on: n, from: 3, to: 4, value: "1" }
const v2 = { on: n, from: 4, to: 6, value: "1, expected 2", role: "warning" }
const readA = { on: a, at: 1, label: "read 0" }
const writeA = { on: a, at: 3, label: "write 1" }
const readB = { on: b, at: 2, label: "read 0", labelSide: "bottom" }
const writeB = { on: b, at: 4, label: "write 1", labelSide: "bottom", role: "warning" }
d.timeline([a, n, b], [
  v0, v1, v2, readA, writeA, readB, writeB,
  { from: v0, to: readA, dashed: true },
  { from: writeA, to: v1 },
  { from: v0, to: readB, dashed: true },
  { from: writeB, to: v2 },
])
```

- An event `{ on, at, label }` is a moment: a dot with its label above it, or on `labelSide`. A lane with events and no spans gets a line through it, and room for the labels.
- A value `{ on, from, to, value }` is what a lane holds for a while, such as a variable: a band with pointed ends and the value in monospace.
- A flow meets a value at the time of its other end, so reads and writes point at the moment they happen. Put the shared lane between the lanes that use it, so flows cross no other lane.

## Scheduling on a time scale

```js
const ra = d.lane("A")
const rb = d.lane("B")
const rc = d.lane("C")
const core1 = d.lane("core 1", { icon: "cpu" })
const core2 = d.lane("core 2", { icon: "cpu" })
d.timeline([
  { group: "Requests", lanes: [ra, rb, rc] },
  { group: "Cores", lanes: [core1, core2] },
], [
  { on: ra, from: 0, to: 3, label: "handle", category: "request A" },
  { on: ra, from: 3, to: 8, label: "db query", state: "waiting", category: "request A" },
  { on: ra, from: 8, to: 10, label: "render", category: "request A" },
  { on: rb, from: 0, to: 4, label: "handle", category: "request B" },
  { on: rb, from: 4, to: 6, label: "disk", state: "waiting", category: "request B" },
  { on: rb, from: 6, to: 9, label: "encode", category: "request B" },
  { on: rc, from: 0, to: 3, label: "queued", state: "ready", category: "request C" },
  { on: rc, from: 3, to: 6, label: "handle", category: "request C" },
  { on: core1, from: 0, to: 3, label: "A", category: "request A" },
  { on: core1, from: 3, to: 6, label: "C", category: "request C" },
  { on: core1, from: 6, to: 9, label: "B", category: "request B" },
  { on: core2, from: 0, to: 4, label: "B", category: "request B" },
  { on: core2, from: 8, to: 10, label: "A", category: "request A" },
], { unit: "ms" })
```

- `{ group, lanes }` puts lanes under a heading. A step that focuses the heading's id, here `requests`, focuses its lanes.
- A category links the work of one request across lanes, as on any element. Its name must not be a lane's id.
- `unit` follows the last tick's time. Ticks are round steps at least 44 units apart, whole numbers when every time is one.

## Reference

| Entry | Meaning |
|---|---|
| `{ on, from, to, label?, state?, id?, role?, category?, stepOnly? }` | A span. Its id is its lane's and its label's, such as `worker-1-parse`, or `worker-1-span` without a label |
| `{ on, from, to, value, id?, role?, category?, stepOnly? }` | A value the lane holds. Its id is its lane's and its value's, such as `counter-0` |
| `{ on, at, label, labelSide?, id?, role?, category?, stepOnly? }` | An event. Its id is its lane's and its label's |
| `{ from, to, label?, dashed?, id?, role?, category?, stepOnly? }` | A flow between entries on two lanes. Its id joins the ids of its ends with `->` |

- Times are numbers from 0. A span or a value ends after it starts, and a lane holds one at a time: an overlapping one is reported and left out.
- A flow leaves a span at its end and enters a span at its start, an event at its dot, and a value at the other end's time. Its two ends are on different lanes; a step that focuses both ends focuses the flow.
- A label must fit inside its span or value. Shorten it, leave it out and say it in a step, or raise `scale`.

| Option | Calls | Meaning |
|---|---|---|
| `scale` | `timeline` | Units per unit of time. Default: the time axis is 600 units wide |
| `step` | `timeline` | Time between ticks, at least 22 units apart. Default: a round step at least 44 units apart |
| `unit` | `timeline` | Text after the last tick's time, such as `"ms"` |
| `laneHeight` | `timeline` | Each lane's height. Default: 56, or 64 for a lane with events |
| `id` | `lane`, `timeline` | The id. A timeline's default is `timeline-1`, `timeline-2`, and so on |
| `icon` | `lane` | A Lucide icon left of the lane's label |
| `role`, `category`, `stepOnly` | `lane` | As on shapes |

- `d.timeline` returns the row that holds the lane headers and the axis, so you can place it like any other grid; with more than one timeline, place each. The column of headers is the timeline's id followed by `-lanes`.
- A lane listed twice, or placed elsewhere too, is reported: the timeline positions its lanes.
