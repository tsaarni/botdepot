---
title: Animations
summary: Write an animation in an `.mdx` document as a diagram and a few lines of JavaScript steps inside `<Animation>`; BotDepot supplies the stage, theme, icons, step buttons, and GSAP.
---

# Animations

An animation explains something that moves or changes: messages between parties, a value that goes stale, an attack, an algorithm at work. Write only what happens. BotDepot supplies the page, colors for light and dark, fonts, step buttons, captions, and sizing.

Use a `<Diagram>` when a still figure or its `steps` are enough: its parts can be quoted, and it needs no script. Animations work only in `.mdx` documents.

~~~mdx
<Animation id="lost-update" caption="Two workers overwrite each other.">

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

</Animation>
~~~

- `json` (optional): the figure it starts from, written as guide `diagram` describes, without `steps`. Leave room for what travels: a `"gap"` of about 160 between parties, and at most three in a row.
- `js`: what happens. It is the body of an async function, so there is nothing to import, export, or start.
- `id` is unique in the document; `caption` is optional. `height` sets the stage's height. Without it, a diagram gets 36 units of room above and below, and a stage without one is 320 high. The diagram is centered; what lies outside the stage is cut off.

## Steps

`step(text, () => { ... })` adds one step. The reader presses Next to play it and Back to undo it. `text` is one or two sentences; only `code` in backticks is formatted. Before the first step the stage shows as you built it, so start with the whole cast in place.

Inside a step, movements play one after another, and so do things added in it. `start` changes when one starts: `"<"` with the one before, `"<0.2"` 0.2 s after that one started, `"+=0.5"` after a pause. Steps build on each other: what a step changed or added stays, and later steps can use its id.

## Movements

A target is a diagram id, an edge id such as `"a->count"`, an element you added, or an id you gave it. Where several are allowed, use `"a b"` or an array.

| Call | Does |
|---|---|
| `send("a->b", "label", { tone, duration, keep, stop })` | A labeled token travels the edge, either way round, or straight if there is no edge. It fades on arrival; `keep: true` leaves it there. `stop: 0.5` ends halfway, for a lost message. Returns the token |
| `set(target, "text")` | Changes the main label, to one line. The box keeps its size and long text shrinks, so give a node a `width` that fits what it will say |
| `tone(targets, "warning")` | Colors it: `accent`, `warning`, `error`, `success`, `muted`, `category1` to `category4`; `plain` gives back the first color |
| `move(target, to, { dx, dy })` | Moves it to a position, as below. Edges do not follow |
| `show(targets)`, `hide(targets)` | Fades in or out |
| `pulse(targets)`, `shake(targets)` | Draws the eye; shake for a failure |
| `focus(targets)`, `focus()` | Dims everything else; brings all back |

Each takes `{ start }`, and most take `duration`. Outside the steps, all but `send` apply at once: use them to set up the first picture, such as `hide("secret")`.

## Adding things

| Call | Adds |
|---|---|
| `box("Label", { size: [w, h] })` | A box; without `size` it fits its label, about 40 high |
| `token("5")` | A pill, for a value or message, about 26 high |
| `text("Label")` | Plain text |
| `icon("lock", { size: [28, 28] })` | A [Lucide](https://lucide.dev/icons) icon. Write the name in the call, so that it can be checked |
| `add(html, { size, class })` | Any HTML or SVG |

All take `at`, `dx`, `dy`, `id`, `tone`, and `start`, and return the element. Added outside the steps, they are there from the start; inside a step, they appear in it.

`at` is where the center goes: a target, `[x, y]`, or `{x, y}`, moved by `dx` and `dy`. `{ at: "server", dy: 50 }` is just below a box. The stage is 640 units wide, or as wide as its diagram, and `[0, 0]` is its top left.

- `along("a->b", 0.5)` is the point halfway along an edge, such as where someone listens in: `send("a->b", "key"); send("b->a", "ok"); token("copy", { at: along("a->b", 0.5), start: "<" })`.
- `center(target)` is where something is at that point of the story, as `{x, y}`.
- `el(id)` is an element, `stage` the whole stage, and `width` and `height` its size.

## Anything else is GSAP

The helpers add to a normal [GSAP](https://gsap.com/docs/v3/) timeline, which each step receives:

```js
step("The gate opens.", (tl) => {
  tl.to(el("gate"), { rotation: 90, transformOrigin: "0% 50%", duration: 0.6 });
  send("client->server", "GET /");
});
```

- Compute instead of repeating yourself: a loop can run the real algorithm and call `step` for each round.
- Use `tl.to` and `tl.set`, not `from`, and change the stage in a step only through them, never directly or in a callback, so that Back can undo it.
- For something that never stops, use `gsap.to(..., { repeat: -1 })` outside the steps. A script without steps simply runs.
- In your own HTML, use the theme: `style="color: var(--accent)"`, with `text`, `textMuted`, `surface`, `surfaceRaised`, `border`, `borderControl`, and the tones, which have a fill such as `accentSurface`. `color("accent")` gives the value to a GSAP tween.
- `const mode = option("Defense", ["Off", "On"])` offers the reader a choice above the stage and returns it, at first the first one. Choosing runs the script again from the start, so branch on it.
- Buttons and other controls in your HTML work, with listeners on your own elements.
- Another library: `const d3 = await import("https://cdn.jsdelivr.net/npm/d3@7/+esm")` before the first step.

The script runs in a sandbox: no `fetch`, no remote images, no storage, and libraries only from `cdn.jsdelivr.net`, `unpkg.com`, and `cdnjs.cloudflare.com`.

## Checklist

- One idea per animation, three to eight steps. Each step's text says why, not only what moves.
- Checking the document reports diagram and syntax errors. It does not run the script: a wrong id shows only in the figure, with its line. Compare each id with the diagram before you reply.
