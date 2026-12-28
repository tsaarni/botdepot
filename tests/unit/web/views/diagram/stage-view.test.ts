/**
 * The player against the server: after every step, what `StageView` made of the first drawing is
 * what the server draws for that step. A small stand-in for the DOM holds the SVG.
 */
import assert from "node:assert/strict";
import { it } from "node:test";
import { unesc } from "../../../../../src/diagram-next/render.ts";
import { compileSvgDiagram } from "../../../../../src/diagram-next/svg-diagram.ts";
import { type Playable, stateAfter } from "../../../../../src/figure/recording.ts";
import { changeKinds, itemKinds } from "../../../../../src/figure/recording-check.ts";
import { colorCode } from "../../../../../src/server/documents/animation-code.ts";
import { webStage } from "../../../../../src/server/documents/animation-stage.ts";
import { compileFigure } from "../../../../../src/server/documents/artifacts.ts";
import { fontMeasure } from "../../../../../src/server/documents/font-measure.ts";
import { highlightCodeLines } from "../../../../../src/server/documents/highlight.ts";
import { lucideIcons } from "../../../../../src/server/documents/lucide-icons.ts";
import { stepTextTree } from "../../../../../src/server/documents/markdown.ts";
import { StageView } from "../../../../../src/web/views/diagram/stage-view.ts";

/** As much of an element as `StageView` uses. */
class Fake {
  readonly children: Fake[] = [];
  textContent = "";
  readonly tag: string;
  readonly attributes: Map<string, string>;
  constructor(tag: string, attributes: Map<string, string>) {
    this.tag = tag;
    this.attributes = attributes;
  }
  getAttribute = (name: string) => this.attributes.get(name) ?? null;
  setAttribute = (name: string, value: string) => void this.attributes.set(name, value);
  removeAttribute = (name: string) => void this.attributes.delete(name);
  get classList() {
    return (this.getAttribute("class") ?? "").split(" ").filter(Boolean);
  }
  matches = (selector: string): boolean =>
    selector.split(",").some((one) => {
      const [, tag, name, attribute] = /^(?:([a-z]+)|\.([\w-]+)|\[([\w-]+)\])$/.exec(one) ?? [];
      assert.ok(tag || name || attribute, `the stand-in does not know the selector ${one}`);
      if (tag) return this.tag === tag;
      return name ? this.classList.includes(name) : this.attributes.has(attribute as string);
    });
  querySelectorAll(selector: string): Fake[] {
    const [, own] = /^:scope>(.*)$/.exec(selector) ?? [];
    if (own) return this.children.filter((child) => child.matches(own));
    return this.children.flatMap((child) => [
      ...(child.matches(selector) ? [child] : []),
      ...child.querySelectorAll(selector),
    ]);
  }
  querySelector = (selector: string) => this.querySelectorAll(selector)[0] ?? null;
}

function parsed(svg: string): Fake {
  const root = new Fake("root", new Map());
  const open = [root];
  for (const [, close, tag = "", rest = "", end, text] of svg.matchAll(
    /<(\/?)([\w]+)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>|([^<]+)/g,
  )) {
    const parent = open.at(-1) as Fake;
    if (text !== undefined) parent.textContent += unesc(text);
    else if (close) open.pop();
    else {
      const attributes = [...rest.matchAll(/([\w:-]+)="([^"]*)"/g)];
      const child = new Fake(
        tag,
        new Map(attributes.map(([, name = "", value = ""]) => [name, unesc(value)])),
      );
      parent.children.push(child);
      if (!end) open.push(child);
    }
  }
  assert.equal(open.length, 1);
  return root;
}

/** What a reader sees of the things on the stage, without what is hidden. */
function seen(root: Fake): unknown[] {
  // Both round to parts of a unit that nobody can see, in different places.
  const rounded = (value: string) =>
    value.replace(/-?\d+\.\d+/g, (number) => String(Math.round(Number(number) * 10) / 10));
  const written = (element: Fake): unknown => [
    element.tag,
    [...element.attributes]
      .filter(([name]) => name !== "data-size")
      .map(([name, value]) => [name, rounded(value)])
      .sort(),
    element.textContent,
    // An empty line of a label can be anywhere.
    element.children.filter((one) => one.tag !== "text" || one.textContent).map(written),
  ];
  const isHidden = (one: Fake) => one.getAttribute("visibility") === "hidden";
  const things = root
    .querySelectorAll("[data-item],[data-id]")
    .map((one) =>
      isHidden(one) ? [one.getAttribute("data-item") ?? one.getAttribute("data-id")] : written(one),
    );
  return [root.querySelector("svg")?.getAttribute("viewBox"), ...things];
}

const PARTIES = {
  nodes: { a: "Alpha", b: "Beta", c: { box: "10", width: 90 } },
  grid: ["a b", ". c"],
  gap: 160,
  edges: ["a -> b: says", "b <-> c", "a -> c"],
};
const CHART = {
  nodes: {
    a: "A",
    b: "B",
    s: {
      sequence: ["a", "b"],
      hidden: true,
      do: ["a -> b: ask", { opt: ["b ..>> a: answer"] }, "note a: noted"],
    },
  },
  grid: ["s"],
};
const cases: [what: string, json: object, js: string][] = [
  [
    "every kind of thing",
    PARTIES,
    `const list = row([box("one"), box("two words", { size: [60, 60] })], { title: "List", frame: true, slots: 3, below: "a", gap: 90 });
     text("words", { above: "a" }); icon("lock", { above: "b" }); dot({ rightOf: "b" });
     connect("a", list, { label: "line", bend: 30 }); connect("b", [700, 300], { lost: 0.5, dashed: true });
     shape("M10 10 L60 40", { id: "s", fill: true });
     step("Add.", () => { token("new", { in: list }); cut("a->b"); shape("M0 0 H30", { id: "t" }); });`,
  ],
  [
    "every kind of change",
    PARTIES,
    `const list = column([box("one"), box("two")], { title: "List", below: "a", gap: 90 });
     const wide = box("short", { below: "c", size: [70, 60] });
     step("Labels.", () => { set("a", "A new and much longer label"); set("c", "25"); set(wide, "now on two lines"); set(list, "Things"); });
     step("Looks.", () => { tone("a a->b", "error"); focus("a b"); pulse("a"); shake(wide); });
     step("Moves.", () => { focus(); swap("b", "c"); move(list, { dx: 30 }); move(wide, { dy: 10, bend: 9 }); });
     step("Messages.", () => { send("a->b", "gone"); send("a->c", "lost", { lost: 0.5 }); send("b->a", "in", { into: true }); });
     step("Shows.", () => { hide("a->c"); connect("a", "b", { id: "l" }); hide("l"); show("a->c l"); });`,
  ],
  [
    "code, pointers, and notes",
    PARTIES,
    `const cells = [box("1"), box("2"), box("3")];
     row(cells, { below: "a", gap: 70 });
     code("if (a) {\\n  b();\\n}", { id: "walk", lang: "ts", below: "c", gap: 60 });
     const [lo, hi] = [pointer("lo", cells[0]), pointer("", cells[2])];
     const all = note("a", "A note that is long enough to need a second line");
     step("One.", () => { focus("walk:2"); move(lo, cells[2]); brace(cells, "all", { id: "all" }); note("a->b", "New"); });
     step("Two.", () => { tone("walk:1-2", "muted"); set(all, "Short"); set(lo, "low"); zoom("walk"); });
     step("Three.", () => { focus("a"); move("a", { dy: -20 }); zoom(); hide("all"); });`,
  ],
  [
    "motion that goes on, and plain properties",
    PARTIES,
    `connect("b", "a", { id: "l", bend: 40 });
     const cog = icon("lock", { above: "b" });
     step("One.", () => { flow("a->b->c", { stagger: 0.3 }); spin(["c", cog]); blink("b"); flow("l"); });
     step("Two.", () => { move("b", { dy: 40 }); rest("b->c"); animate("c", { scale: 1.5, rotate: 30 }); animate(cog, { opacity: 0.5 }, { repeat: 2 }); });
     step("Three.", () => { rest(); animate("a b", { scale: (s) => s * 2 }); });`,
  ],
  [
    "a hidden sequence",
    CHART,
    `step("One.", () => show("ask", { lost: 0.5 }));
     step("Two.", () => { show("answer"); show("note-noted"); tone("answer", "success"); });
     step("Three.", () => { hide("ask"); show("ask"); });`,
  ],
];

/** What the cases recorded so far. */
const recorded = { items: new Set<string>(), changes: new Set<string>() };

for (const [what, json, js] of cases)
  it(`the player shows ${what} as the server draws it`, async () => {
    const source = JSON.stringify(json);
    const { animation, diagnostics } = await compileFigure(
      { source: { json: source, js }, diagnostics: [] },
      stepTextTree,
    );
    assert.ok(animation, diagnostics.map(({ message }) => message).join("\n"));
    const { recording, stage } = animation.playable as Playable;
    for (const { items, changes } of Object.values(recording.steps)) {
      for (const { kind } of items) recorded.items.add(kind);
      for (const change of changes)
        for (const kind of changeKinds) if (kind in change) recorded.changes.add(kind);
    }
    const icons = lucideIcons();
    const { colors } = await colorCode(recording, highlightCodeLines);
    const { result } = compileSvgDiagram(source, { measure: fontMeasure().measure, icons });
    const { scene } = result;
    assert.ok(scene);
    const draw = (state: ReturnType<typeof stateAfter>) =>
      webStage(recording, { ...result, scene }, icons.body, colors, state);
    const page = parsed(stage);
    const view = new StageView(page as unknown as ParentNode, recording);
    const [run] = recording.runs;
    assert.ok(run);
    // Forward, and then back to each picture.
    const forward = run.steps.map((_, i) => i + 1);
    for (const count of [0, ...forward, ...forward.toReversed(), 0]) {
      const state = stateAfter(recording, run, count);
      view.show(state);
      assert.deepEqual(seen(page), seen(parsed(draw(state))), `after step ${count}`);
    }
  });

it("the cases have every kind of item and change", () => {
  assert.deepEqual([...recorded.items].sort(), itemKinds.toSorted());
  assert.deepEqual([...recorded.changes].sort(), changeKinds.toSorted());
});
