---
title: Animations
summary: Write an animation, for a reply or a document, as a diagram and a few lines of JavaScript steps; BotDepot supplies the stage, theme, icons, step buttons, and GSAP.
---

# Animations

An animation explains something that moves or changes: messages between parties, a value that goes stale, an attack, an algorithm at work. Write only what happens. BotDepot supplies the page, colors for light and dark, fonts, step buttons, captions, and sizing.

An animation is a `<Diagram>` with a `js` block. Leave the script out when a still figure or its `steps` are enough: the parts of a still figure can be quoted. In a document (an `.mdx` file) it is written in the tag:

~~~mdx
<Diagram id="lost-update" caption="Two workers overwrite each other.">

```json
{
  "nodes": {"a": "Worker A", "count": {"cylinder": "count = 5"}, "b": "Worker B"},
  "grid": ["a count b"],
  "gap": 160,
  "edges": ["a -> count", "b -> count"]
}
```

```js
step("Both workers read `5`.", () => {
  send("count->a", "5");
  send("count->b", "5", { start: "<" });
});
step("A adds one and writes `6`.", () => {
  send("a->count", "6");
  set("count", "count = 6");
});
step("B does the same with its old value, so one update is lost.", () => {
  send("b->count", "6", { tone: "warning" });
  tone("count", "warning");
  shake("count", { start: "<" });
});
```

</Diagram>
~~~

In a reply, submit the two code blocks, with their fences, under the `id`, as guide `diagram` describes, and write the tag without content: `<Diagram id="lost-update" caption="Two workers overwrite each other." />`.

- `json` (optional): the figure it starts from, written as guide `diagram` describes, without `steps`, which the script has. Leave room for what travels: a `"gap"` of about 160 between parties, and at most three in a row.
- `js`: what happens. It is the body of an async function, so there is nothing to import, export, or start.
- `id` is unique in the document or session; `caption` is optional. `height` on the tag sets the stage's height. Without it, a diagram gets 36 units of room above and below, and a stage without one is 320 high. The diagram is centered; what lies outside the stage is cut off.

## Steps

`step(text, () => { ... })` adds one step. The reader presses Next to play it and Back to undo it. `text` is one or two sentences; only `code` in backticks is formatted. Before the first step the stage shows as you built it, so start with the whole cast in place.

Inside a step, movements play one after another, and so do things added in it. `start` changes when one starts: `"<"` with the one before, `"<0.2"` 0.2 s after that one started, `"+=0.5"` after a pause. Steps build on each other: what a step changed or added stays, and later steps can use its id.

## Still pictures between steps

A movement is over in a second, and most readers look at the picture after it. When a step ends, the still picture must show what happened in it: who sent what, what was lost, what each party now has.

- A message stays where it arrived. Remove it when the story is done with it, usually first in a later step: `send("a->b", "hello", { id: "hello" })`, then `hide("hello")`. Old messages left behind crowd the stage and look current.
- What a party keeps, such as a key or a stolen code, goes next to its box: `move("code", "thief", { dy: 44 })`.
- Never hide a message in the step that sends it, even when `set` writes its value into the receiver: nobody can read it while it moves.
- When the order of many messages is the point, draw a sequence chart: a line down from each party, and for each message a `connect` between two points with a `token` on it, each lower than the last.

## Movements

A target is a diagram id, an edge id such as `"a->count"`, a field of a record such as `"tcp.flags"`, an element you added, or an id you gave it. Where several are allowed, use `"a b"` or an array.

| Call | Does |
|---|---|
| `send("a->b", "label", { id, tone, dx, dy, duration, stop })` | A labeled token travels the edge, either way round, or straight if there is no edge. It stays beside the receiver until you hide it. `stop: 0.5` ends halfway, for a lost message; `dy: -30` travels above the edge, clear of a message already there. Returns the token |
| `set(target, "text")` | Changes the main label, to one line. The box keeps its size and long text shrinks, so give a node a `width` that fits what it will say. In a record, write the values that change as fields (`"columns": 32`, `"Flags:8 | Window:16"`): a row with ` | ` columns turns into one text |
| `tone(targets, "warning")` | Colors it: `accent`, `warning`, `error`, `success`, `muted`, `category1` to `category4`; `plain` gives back the first color |
| `move(target, to, { dx, dy, bend })` | Moves it to a position, as below. Lines of `connect` follow; edges of the diagram do not. `bend` curves the way, in units, left of travel |
| `swap(a, b)` | The two trade places, passing each other in a curve. If your script keeps them in an array, swap them there too |
| `connect(from, to, { label, tone, dashed, bend, head, stop, id })` | A line draws itself between two boxes and follows them when they move. An end can also be a point `[x, y]`. `stop: 0.7` ends it there with a cross, for what never arrives; `head: false` leaves out the arrowhead |
| `cut("a->b", { at, tone, id })` | A cross on a line or edge, for a broken connection. It stays until `hide("cut-a->b")` |
| `show(targets)`, `hide(targets)` | Fades in or out |
| `pulse(targets)`, `shake(targets)` | Draws the eye; shake for a failure |
| `focus(targets)`, `focus()` | Gives them a heavier outline and dims everything else; brings all back |

Each takes `{ start }`, and most take `duration`. A line of `connect` has the id `from->to`, and `send`, `tone`, `hide`, and `focus` take it like an edge; give a line between points, or a second one between the same boxes, its own `id`. For boxes that will move, use `connect` and leave the edge out of the diagram.

Outside the steps, all but `send` apply at once: use them to set up the first picture, such as `hide("secret")`.

## Adding things

| Call | Adds |
|---|---|
| `box("Label", { size: [w, h] })` | A box; without `size` it fits its label, about 40 high |
| `token("5")` | A pill, for a value or message, about 26 high |
| `text("Label")` | Plain text |
| `icon("lock", { size: [28, 28] })` | A [Lucide](https://lucide.dev/icons) icon. Write the name in the call, so that it can be checked |
| `circle({ size: 34 })` | A circle, `size` across |
| `draw("M265 80 L277 266 H367", { fill, dashed, tone, id })` | An SVG path in units of the stage, for any other outline: a container, a curve, a bracket. In a step it draws itself. `fill: true` fills it. It lies above the diagram and below what the other calls add |
| `add(html, { size, class })` | Any HTML or SVG, for an illustration the others cannot draw. `tone` does not color what is inside |

Draw with these rather than with your own HTML, since they have the theme's look and work with every movement above. A plain line is `connect([x, 90], [x, 410], { head: false })`.

All but `draw` take `at`, `dx`, `dy`, `id`, `tone`, and `start`, and return the element. Added outside the steps, they are there from the start; inside a step, they appear in it.

`at` is where the center goes: a target, `[x, y]`, or `{x, y}`, moved by `dx` and `dy`. `{ at: "server", dy: 50 }` is just below a box. The stage is 640 units wide, or as wide as its diagram, and `[0, 0]` is its top left.

- `along("a->b", 0.5)` is the point halfway along an edge, such as where someone listens in: `send("a->b", "key"); token("copy", { at: along("a->b", 0.5), start: "<" })`.
- `center(target)` is where something is at that point of the story, as `{x, y}`.
- `el(id)` is an element, `stage` the whole stage, and `width` and `height` its size.

## Custom motion with GSAP

The helpers add to a normal [GSAP](https://gsap.com/docs/v3/) timeline, which each step receives:

```js
step("The gate opens.", (tl) => {
  tl.to(el("gate"), { rotation: 90, transformOrigin: "0% 50%", duration: 0.6 });
  send("client->server", "GET /");
});
```

- Compute instead of repeating yourself: a loop can run the real algorithm and call `step` for each round.
- Use `tl.to` and `tl.set`, not `from`, and change the stage in a step only through them, never directly or in a callback, so that Back can undo it.
- Change colors and labels with `tone` and `set`, which avoid flicker. In your own tweens, fade `opacity` instead of a color from or to transparent, which passes through gray, and fade the old text out before the new one in.
- For something that never stops, use `gsap.to(..., { repeat: -1 })` outside the steps. A script without steps simply runs.
- In your own HTML, use the theme: `style="color: var(--accent)"`, with `text`, `textMuted`, `surface`, `surfaceRaised`, `border`, `borderControl`, and the tones, which have a fill such as `accentSurface`. `color("accent")` gives the value to a GSAP tween.
- `const mode = option("Defense", ["Off", "On"])` offers the reader a choice above the stage and returns it, at first the first one. Choosing runs the script again from the start, so branch on it.
- Buttons and other controls in your HTML work, with listeners on your own elements.
- Another library: `const d3 = await import("https://cdn.jsdelivr.net/npm/d3@7/+esm")` before the first step.

The script runs in a sandbox: no `fetch`, no remote images, no storage, and libraries only from `cdn.jsdelivr.net`, `unpkg.com`, and `cdnjs.cloudflare.com`.

## Checklist

- One idea per animation, three to eight steps. Each step's text says why, not only what moves.
- Go through the steps as still pictures: does each show what its text says, with nothing on top of anything else and nothing left from a finished exchange?
- Submitting it, or checking the document, reports diagram and syntax errors. That does not run the script: a wrong id shows only in the figure, with its line. Compare each id with the diagram before you reply.
