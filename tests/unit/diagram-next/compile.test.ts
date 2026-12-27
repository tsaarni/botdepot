/** The JSON diagram compiler: every guide example compiles clean, and the hints agents rely on. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseArrow } from "../../../src/diagram-next/arrow.ts";
import { compileNext } from "../../../src/diagram-next/compile.ts";
import { segmentHits } from "../../../src/diagram-next/geom.ts";
import { stepFocus } from "../../../src/diagram-next/step-view.ts";
import { lightPaint } from "../../../src/diagram-next/style.ts";
import { compileSvgDiagram } from "../../../src/diagram-next/svg-diagram.ts";
import type { Lookups, Rect, Vec } from "../../../src/diagram-next/types.ts";

const lookups: Lookups = {
  measure: (text, font) => text.length * font.size * 0.55,
  icons: {
    body: (name) => (["lock", "server", "user"].includes(name) ? "<path/>" : undefined),
    names: ["lock", "server", "user"],
  },
  // Every data reference reads one small run, for the guide's chart examples.
  data: () => ({
    text: "elapsed_s,p50_ms,p99_ms,cpu_cores\n0,40,120,0.5\n10,42,130,0.6\n20,41,125,0.55\n",
  }),
};
const compile = (doc: unknown) => compileNext(JSON.stringify(doc), lookups);
const codes = (doc: unknown) => compile(doc).diagnostics.map((d) => d.code);

test("every JSON example in the guide compiles without diagnostics", () => {
  const guide = readFileSync(
    new URL("../../../src/server/prompts/guides/agent-diagram.mdx", import.meta.url),
    "utf8",
  );
  const blocks = [...guide.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1] as string);
  assert.ok(blocks.length >= 7);
  for (const block of blocks) {
    const doc = JSON.parse(block);
    // The marked text example is one node, shown without its document.
    const source = doc.nodes ? block : JSON.stringify({ nodes: doc });
    const result = compileNext(source, lookups);
    assert.deepEqual(result.diagnostics, [], block);
    assert.ok(result.svg.startsWith("<svg"));
  }
});

test("arrow lines parse heads, dashes, fans, and chains", () => {
  assert.deepEqual(parseArrow("db ..>> api: rows"), {
    hops: [{ from: ["db"], to: ["api"] }],
    dashed: true,
    head: "open",
    label: "rows",
  });
  assert.deepEqual(parseArrow("a, b -> c -> d"), {
    hops: [
      { from: ["a", "b"], to: ["c"] },
      { from: ["c"], to: ["d"] },
    ],
    dashed: false,
    head: "filled",
  });
  assert.deepEqual(parseArrow("orders-api->cache"), {
    hops: [{ from: ["orders-api"], to: ["cache"] }],
    dashed: false,
    head: "filled",
  });
  assert.equal(typeof parseArrow("a => b"), "string");
});

test("ids are the keys, edges get from->to, and steps can name both", () => {
  const result = compile({ nodes: { a: "A", b: "B" }, grid: ["a b"], edges: ["a -> b", "a -> b"] });
  for (const id of ["a", "b", "a->b", "a->b-2"]) assert.ok(result.ids.includes(id), id);
});

test("hints name the nearest id, kind, and option", () => {
  const result = compile({
    nodes: { api: { cylnder: "A" }, db: { box: "B", rol: "x" } },
    grid: ["api db"],
    edges: ["api -> dbb"],
  });
  const text = result.diagnostics.map((d) => d.message).join("\n");
  assert.match(text, /Did you mean "cylinder"/);
  assert.match(text, /Did you mean "role"/);
  assert.match(text, /Did you mean "db"/);
  assert.equal(result.ok, false);
});

test("an edge that goes around a node is reported with the node, until the grid is rearranged", () => {
  const doc = (grid: string[]) => ({
    nodes: { a: "A", b: "B", c: "C" },
    grid,
    edges: ["a -> b", "b -> c", "a -> c"],
  });
  const [detour, ...rest] = compile(doc(["a b c"])).diagnostics;
  assert.equal(detour?.code, "detour");
  assert.match(detour?.message ?? "", /^a->c goes around b\. /);
  assert.deepEqual(detour?.ids, ["a->c", "b"]);
  assert.deepEqual(rest, []);
  assert.deepEqual(codes(doc(["a b", ". c"])), []);
});

test("an edge that goes around another edge is reported with that edge", () => {
  const { diagnostics } = compile({
    nodes: { a: "A", b: "B", up: "Up", down: "Down" },
    grid: [". up .", "a . b", ". down ."],
    edges: ["up -> down", "a -> b"],
  });
  const detour = diagnostics.find((d) => d.code === "detour");
  assert.match(detour?.message ?? "", /goes around (up->down|a->b)\. /);
});

test("a detour between enclosures asks to reorder the cells inside them", () => {
  const doc = (server: string[]) => ({
    nodes: {
      server: { group: server, title: "Server" },
      browser: { group: ["page"], title: "Browser" },
      api: "API",
      db: "DB",
      page: "Page",
    },
    grid: ["server", "browser"],
    edges: ["api -> page"],
  });
  const detour = compile(doc(["api", "db"])).diagnostics.find((d) => d.code === "detour");
  assert.match(detour?.message ?? "", /^api->page goes around db\. Reorder the cells inside/);
  assert.ok(!codes(doc(["db", "api"])).includes("detour"));
});

test("a record between its own fields is no detour", () => {
  const doc = {
    nodes: {
      users: { record: ["id | uuid", "name | text"] },
      orders: { record: ["id | uuid", "user_id | uuid"] },
    },
    grid: ["users orders"],
    edges: ["orders.user_id -> users.id"],
  };
  assert.ok(!codes(doc).includes("detour"));
});

test("a crossing is routed around with a detour warning, or reported with both edges", () => {
  const nodes = { a: "A", b: "B", c: "C", d: "D" };
  const edges = ["a -> d", "b -> c"];
  assert.deepEqual(codes({ nodes, grid: ["a b", "c d"], edges }), ["detour"]);
  assert.deepEqual(codes({ nodes, grid: ["a b", "d c"], edges }), []);
  const forced = compile({
    nodes,
    grid: ["a b", "c d"],
    edges,
    set: { "a->d b->c": { route: "straight" } },
  });
  const crossing = forced.diagnostics.find((d) => d.code === "crossing");
  assert.match(crossing?.message ?? "", /^a->d crosses b->c\. /);
});

test("edges on one side of a node attach apart, so none detours or runs into another's bend", () => {
  const { scene } = compile({
    nodes: { hp: "Proxy", contour: "Contour", client: "Client", before: "Before", after: "After" },
    grid: [". hp contour", "before . after", "client . ."],
    edges: [
      "hp -> contour: watched",
      "contour -> before: table",
      "contour -> after: table",
      "client -> before",
      "client -> after",
    ],
  });
  const points = (id: string) => scene?.wires.find((w) => w.id === id)?.points ?? [];
  assert.equal(points("hp->contour").length, 2);
  assert.equal(points("contour->after").length, 2);
  const bends = (id: string) => points(id).slice(1, -1);
  for (const p of bends("contour->before"))
    for (const q of bends("client->after"))
      assert.ok(Math.hypot(p.x - q.x, p.y - q.y) >= 8, "bends of unrelated edges touch");
});

test("edges keep away from the corners of boxes that have room", () => {
  const nodes = { a: "A", b: "B", c: "C", d: "D" };
  const docs = [
    // A fan, whose lines between the centers would leave at the corners.
    { nodes, grid: [". b", "a c", ". d"], edges: ["a -> b, c, d"] },
    // Two boxes that face each other for a few units only.
    {
      nodes: { ...nodes, g: { group: ["b", "c", "d"], gap: 0 } },
      grid: ["a g"],
      edges: ["a -> b"],
    },
    {
      nodes: { a: "A", b: "B", c: "C", g: { group: ["b", "c"], gap: 24 } },
      grid: ["a g"],
      edges: ["a -> b"],
    },
  ];
  for (const doc of docs) {
    const { scene } = compile(doc);
    for (const { id, points, ends = [] } of scene?.wires ?? [])
      for (const [i, v] of ([points[0], points.at(-1)] as Vec[]).entries()) {
        const shape = scene?.shapes.find((s) => s.id === ends[i]);
        assert.ok(shape);
        const { x, y, w, h } = shape.rect;
        const [dx, dy] = [Math.min(v.x - x, x + w - v.x), Math.min(v.y - y, y + h - v.y)];
        assert.ok(
          Math.max(dx, dy) > 11,
          `${id} meets ${ends[i]} ${Math.max(dx, dy)} from a corner`,
        );
      }
  }
});

test("edges fanning out to one side all run straight, though one is steeper", () => {
  const { scene } = compile({
    nodes: {
      hub: "Hub",
      n1: { group: ["a", "p"], title: "Node 1" },
      n2: { group: ["b", "q"], title: "Node 2" },
      a: "A",
      b: "B",
      p: "P",
      q: "Q",
    },
    grid: ["hub n1", "hub n2"],
    edges: ["hub -> a, b"],
  });
  const legs = scene?.wires.map((w) => w.points.length - 1);
  assert.deepEqual(legs, [1, 1]);
});

test("comments and trailing commas are allowed; broken JSON points at the spot", () => {
  assert.ok(compileNext('{"nodes": {"a": "A",}, // note\n "grid": ["a"],}', lookups).ok);
  const broken = compileNext('{"nodes": {"a": "A"} "grid": ["a"]}', lookups);
  assert.equal(broken.ok, false);
  assert.match(broken.diagnostics[0]?.message ?? "", /line 1, column/);
});

test("gaps widen so an edge label fits between its cells", () => {
  const label = "a long label that needs room";
  const narrow = compile({ nodes: { a: "A", b: "B" }, grid: ["a b"], edges: ["a -> b"] });
  const wide = compile({ nodes: { a: "A", b: "B" }, grid: ["a b"], edges: [`a -> b: ${label}`] });
  assert.ok(wide.width - narrow.width > 50);
  assert.deepEqual(
    codes({ nodes: { a: "A", b: "B" }, grid: ["a b"], edges: [`a -> b: ${label}`] }),
    [],
  );
});

test("a too wide figure names an edge label only when the label widens its gap", () => {
  const ids = ["a", "b", "c", "d", "e", "f"];
  const hint = (label: string) =>
    compileNext(
      JSON.stringify({
        nodes: Object.fromEntries(ids.map((id) => [id, `The ${id} service node`])),
        grid: [ids.join(" ")],
        edges: [`a -> b: ${label}`],
      }),
      lookups,
    ).diagnostics.find((d) => d.code === "too-wide")?.message ?? "";
  assert.match(hint("yes"), /In its widest grid row, "a b c d e f"/);
  assert.doesNotMatch(hint("yes"), /edge label/);
  assert.match(hint("a long label that needs room"), /edge label "a long label/);
});

test("timeline flows meet the entry at each named moment", () => {
  const doc = {
    nodes: {
      a: { lane: "A" },
      b: { lane: "B" },
      t: { timeline: ["a", "b"], do: ["a 0-2: x", "b 2-4: y", "a@2 -> b@2", "a@1 -> b@1"] },
    },
    grid: ["t"],
  };
  const result = compile(doc);
  assert.ok(result.ids.includes("a-x->b-y"));
  assert.match(result.diagnostics.map((d) => d.message).join(), /no span, value, or event at b@1/);
});

test("bad option values are reported, not looped on or crashed on", () => {
  const timeline = { nodes: { t: { timeline: ["w1 0-2: run"], step: 0 } } };
  assert.ok(codes(timeline).includes("step"));
  const ruler = {
    nodes: { r: { record: ["a:4 | b:4"], columns: 8, ruler: { top: { every: -1 } } } },
  };
  assert.ok(codes(ruler).includes("every"));
  const loop = { nodes: { a: "A" }, edges: ["a -> a"], set: { "a->a": { loop: "up" } } };
  const result = compile(loop);
  assert.ok(result.diagnostics.some((d) => d.code === "option" && d.ids.includes("a->a")));
  assert.ok(result.svg.startsWith("<svg"));
  for (const kid of [{}, null, 3])
    assert.ok(codes({ nodes: { t: { tree: { Root: [kid] } } } }).includes("tree"));
  assert.ok(codes({ nodes: { t: { tree: { Root: ["a"], Lost: ["b"] } } } }).includes("tree"));
  assert.ok(codes({ nodes: { r: { record: ["Flag:0"], columns: 8 } } }).includes("record"));
  const marks = { nodes: { m: { marks: { x: { lines: [3, 1] } }, text: "a\nb\nc" } } };
  assert.ok(codes(marks).includes("mark"));
});

test("a note over an unknown participant is reported and leaves no NaN", () => {
  const result = compile({ nodes: { s: { sequence: ["api", "db"], do: ["note typo: hi"] } } });
  assert.ok(result.diagnostics.some((d) => d.code === "unknown-id"));
  assert.ok(!result.svg.includes("NaN"));
});

test("derived ids never take a node's id", () => {
  const result = compile({
    nodes: { query: "Query", s: { sequence: ["api", "db"], do: ["api -> db: query"] } },
    grid: ["query s"],
  });
  assert.equal(result.svg.match(/data-id="query"/g)?.length, 1);
  assert.ok(result.ids.includes("query-2"));
});

test("set styles sequence notes", () => {
  const result = compile({
    nodes: { s: { sequence: ["api"], do: ["note api: hello"] } },
    set: { "note-hello": { role: "warning" } },
  });
  assert.match(result.svg, /data-id="note-hello" class="[^"]*warning/);
});

test("the picture is wide enough for its labels and legend", () => {
  const label = "a very long start label that reaches well past its cell";
  const result = compile({ nodes: { a: { start: label } } });
  assert.ok(result.width >= lookups.measure(label, { family: "", size: 11, weight: 400 }));
});

test("set naming no element is reported, and repeat edges keep their ends", () => {
  const doc = { nodes: { a: "A" }, set: { b: { role: "accent" } } };
  assert.ok(codes(doc).includes("unknown-id"));
  const twice = { nodes: { a: "A", b: "B" }, edges: ["a -> b", "a -> b"] };
  assert.ok(!codes(twice).includes("edge-through-shape"));
});

test("ids are escaped in the SVG", () => {
  const result = compile({ nodes: { 'a"&<b': "A" } });
  assert.ok(result.svg.includes('data-id="a&quot;&amp;&lt;b"'));
});

test("set gives every kind's wires the same options, and checks their keys", () => {
  const result = compile({
    nodes: {
      s: { sequence: ["api", "db"], do: ["api -> db: query"] },
      t: { timeline: ["w1", "w2"], do: ["w1 0-2: a", "w2 2-4: b", "w1@2 -> w2@2"] },
      r: { tree: { Root: ["Leaf"] } },
    },
    grid: ["s", "t", "r"],
    set: {
      query: { dashed: true, label: "select" },
      "w1-a->w2-b": { dashed: true },
      "root->leaf": { dashd: true },
    },
  });
  const wire = (id: string) => result.scene?.wires.find((w) => w.id === id);
  assert.equal(wire("query")?.dashed, true);
  assert.equal(wire("query")?.label?.text, "select");
  assert.equal(wire("w1-a->w2-b")?.dashed, true);
  assert.ok(result.diagnostics.some((d) => d.code === "option" && d.ids.includes("root->leaf")));
});

test("a timeline flow draws its arrow as written", () => {
  const result = compile({
    nodes: {
      t: {
        timeline: ["w1", "w2"],
        do: ["w1 0-2: a", "w2 0-2: b", "w1@1 -- w2@1", "w1@2 <-> w2@2"],
      },
    },
    grid: ["t"],
  });
  const [line, both] = result.scene?.wires ?? [];
  assert.equal(line?.head, undefined);
  assert.equal(both?.head, "filled");
  assert.equal(both?.tail, "filled");
});

test("a text mark must occur exactly once", () => {
  const marks = (m: unknown) => codes({ nodes: { t: { marks: { k: m }, text: "ab ab\ncd\nef" } } });
  assert.ok(marks("ab").includes("mark"));
  assert.ok(marks("b\nc").includes("mark"));
  assert.ok(marks("zz").includes("mark"));
  assert.ok(marks("").includes("mark"));
  assert.deepEqual(marks("cd"), []);
});

test("markdown links draw as links, keep their label for ids and wrapping, and stay safe", () => {
  const result = compile({
    nodes: {
      a: { box: "See [the auth docs](docs/auth.md) first", width: 120 },
      b: "[API](https://x.io)",
    },
    edges: ["a -> b: [why](#why)"],
  });
  assert.deepEqual(result.diagnostics, []);
  assert.match(result.svg, /<a href="docs\/auth.md">[\s\S]*?>the auth docs<\/text>/);
  assert.match(result.svg, /<a href="https:\/\/x.io">/);
  assert.match(result.svg, /<a href="#why">/);
  assert.ok(!result.svg.includes("]("));
  // The link's label stays on one line although the box wraps at 120 units.
  assert.ok(
    result.scene?.shapes
      .find((s) => s.id === "a")
      ?.lines.some((l) => l.text.includes("[the auth docs](docs/auth.md)")),
  );
  const named = compile({
    nodes: { s: { sequence: ["[Auth](docs/auth.md)", "db"], do: ["auth -> db: q"] } },
  });
  assert.ok(named.ids.includes("auth"));
  const unsafe = compile({ nodes: { a: "[click](javascript:alert(1))" } });
  assert.ok(unsafe.diagnostics.some((d) => d.code === "link"));
  assert.ok(!unsafe.svg.includes("<a "));
  assert.ok(unsafe.diagnostics.some((d) => d.message.includes('"javascript:alert(1)"')));
  assert.match(
    compile({ nodes: { a: "[f](https://w.org/f_(x))" } }).svg,
    /href="https:\/\/w.org\/f_\(x\)"/,
  );
});

test("paint sets the colors, and darkPaint adds them for dark mode", () => {
  const doc = JSON.stringify({ nodes: { a: { box: "A", role: "accent" } } });
  const paint = { ...lightPaint, colors: { ...lightPaint.colors, accent: "#ff0000" } };
  const dark = { ...lightPaint, colors: { ...lightPaint.colors, accent: "#00ff00" } };
  const plain = compileNext(doc, lookups).svg;
  assert.ok(plain.includes(lightPaint.colors.accent as string) && !plain.includes("@media"));
  const custom = compileNext(doc, lookups, { paint, darkPaint: dark }).svg;
  assert.ok(custom.includes("#ff0000"));
  assert.match(custom, /@media \(prefers-color-scheme: dark\)\{[\s\S]*#00ff00/);
});

test("an edge along an enclosure's outline is reported, and one clear of it is not", () => {
  // The enclosure is 140 wide and starts at x 0, as do a and b, whose middles the edge joins.
  const doc = (width: number) => ({
    nodes: {
      a: { box: "A", width },
      server: { group: ["m"], title: "Server" },
      m: { box: "M", width: 100 },
      b: { box: "B", width },
    },
    grid: ["a", "server", "b"],
    align: "start",
    edges: ["a -> b"],
    set: { "a->b": { route: "straight" } },
  });
  const [hug] = compile(doc(264)).diagnostics;
  assert.equal(hug?.code, "edge-hugs-frame");
  assert.deepEqual(hug?.ids, ["a->b", "server"]);
  assert.deepEqual(codes(doc(400)), []);
});

test("a figure whose every shape is stepOnly is rejected, since it is empty outside its steps", () => {
  const doc = (stepOnly: boolean) => ({
    nodes: { a: { box: "A", stepOnly: true }, b: { box: "B", stepOnly } },
    grid: ["a b"],
  });
  const all = compile(doc(true));
  assert.equal(all.ok, false);
  assert.deepEqual(
    all.diagnostics.map((d) => d.code),
    ["all-step-only"],
  );
  assert.ok(!codes(doc(false)).includes("all-step-only"));
});

test("an edge can end at the border of a drawn group", () => {
  const groups = {
    langs: { group: ["go", "java", "python"], title: "Languages", gap: 8, same: true },
    ...{ go: "Go", java: "Java", python: "Python", model: "Shared model" },
    checks: { group: ["reuse deps", "size api"], title: "Checks", gap: 8, same: true },
    ...{ reuse: "reuse", deps: "deps", size: "size", api: "api" },
  };
  const routed = (doc: object) => {
    const { diagnostics, scene, ends } = compile({ nodes: groups, ...doc });
    assert.deepEqual(diagnostics, []);
    const rect = (id: string) =>
      [...(scene?.frames ?? []), ...(scene?.shapes ?? [])].find((e) => e.id === id)?.rect as Rect;
    const points = (id: string) => scene?.wires.find((w) => w.id === id)?.points as Vec[];
    return { rect, points, ends };
  };
  const right = ({ x, w }: Rect) => x + w;

  const row = routed({
    grid: ["langs model checks"],
    edges: ["langs -> model: parse", "model -> checks: read"],
    steps: [{ focus: "langs model", text: "Parse." }],
  });
  const [parse, read] = [row.points("langs->model"), row.points("model->checks")];
  for (const line of [parse, read]) {
    assert.equal(line.length, 2);
    assert.equal(line[0]?.y, line[1]?.y);
  }
  assert.equal(parse[0]?.x, right(row.rect("langs")));
  assert.equal(read[1]?.x, row.rect("checks").x);
  assert.ok(stepFocus(["checks", "model"], {}, row.ends).elements.has("model->checks"));

  const both = routed({
    grid: ["langs checks", "model model"],
    edges: ["langs -> checks", "model -> checks"],
  }).points("langs->checks");
  assert.equal(both.length, 2);
  assert.equal(both[0]?.y, both[1]?.y);

  // From above, the line passes beside the title, which is over the middle of the shape.
  const above = routed({
    nodes: { a: "A", g: { group: ["b c"], title: "A title over the middle" }, b: "B", c: "C" },
    grid: ["a .", "g g"],
    edges: ["a -> g"],
  });
  const g = above.rect("g");
  const end = above.points("a->g").at(-1) as Vec;
  const title = "A title over the middle".length * 11 * 0.55;
  assert.ok(end.y > g.y || end.x > g.x + title, "the edge ends at the title");
});

test("an edge at a group without a border, or into the group itself, says what to do", () => {
  const doc = (group: object, edge: string) => ({
    nodes: { a: "A", g: { group: ["b"], ...group }, b: "B" },
    grid: ["a g"],
    edges: [edge],
  });
  const one = (group: object, edge: string) => {
    const { ok, diagnostics } = compile(doc(group, edge));
    assert.equal(ok, false);
    assert.equal(diagnostics.length, 1);
    return `${diagnostics[0]?.code}: ${diagnostics[0]?.message}`;
  };
  assert.match(one({}, "a -> g"), /^group-not-drawn: .*"g".*Give it a "title", or connect a node/);
  for (const [edge, what] of [
    ["g -> g", "itself"],
    ["g -> b", '"b" inside it'],
    ["b -> g", '"b" inside it'],
  ] as const) {
    const message = one({ title: "G" }, edge);
    assert.ok(message.startsWith("edge-in-group: ") && message.includes(what), message);
  }
});

test("steps are checked against the figure when it compiles", () => {
  const doc = (steps: unknown, extra = {}) => ({
    nodes: { api: "API", note: { box: "Note", stepOnly: true } },
    grid: ["api note"],
    steps,
    ...extra,
  });
  assert.deepEqual(codes(doc([{ focus: "api note", text: "Both." }])), []);
  const unknown = compile(doc([{ focus: "apo note", text: "Typo." }]));
  assert.equal(unknown.ok, false);
  assert.match(unknown.diagnostics[0]?.message ?? "", /Did you mean "api"/);
  assert.deepEqual(codes(doc([{ focus: "api", text: "Only the API." }])), ["step-only-unused"]);
  assert.deepEqual(codes(doc([{ focus: "api" }])), ["type"]);
  assert.deepEqual(codes(doc(undefined, { build: true })), ["build-without-steps"]);
});

test("charts report data that does not match x, misplaced options, and bad marks", () => {
  const chart = (node: object, set = {}) =>
    compile({ nodes: { c: { x: [0, 10, 20], ...node } }, grid: ["c"], set }).diagnostics;
  const short = chart({ chart: { series: { a: [1, 2] } } });
  assert.match(short[0]?.message ?? "", /"y" has 2 values, but x has 3/);
  assert.deepEqual(
    chart({ chart: { series: { a: [1, "2", 3] } } }).map((d) => d.code),
    ["chart-value"],
  );
  const inside = compile({
    nodes: { c: { chart: { x: [0, 1], series: { a: [1, 2] } } } },
    grid: ["c"],
  });
  assert.match(inside.diagnostics[0]?.message ?? "", /put "x" beside "chart"/);
  assert.deepEqual(
    chart({
      chart: { series: { a: [1, 2, 3] }, thresholds: { max: "2" } },
      marks: { x: [9, 5], deploy: 15, late: [5, "14:00"] },
    }).map((d) => d.code),
    ["chart-mark", "chart-mark", "chart-mark"],
  );
  const many = Object.fromEntries(["a", "b", "c", "d", "e"].map((k) => [k, [1, 2, 3]]));
  assert.deepEqual(
    chart({ chart: { series: many } }).map((d) => d.code),
    ["chart-colors"],
  );
  assert.deepEqual(chart({ chart: { series: many } }, { "c.a": { role: "accent" } }), []);
  // Each panel hands out the four colors anew; an accent greys only its own panel.
  const four = (k: string) => Object.fromEntries([1, 2, 3, 4].map((i) => [`${k}${i}`, [1, 2, 3]]));
  assert.deepEqual(chart({ chart: [{ series: four("a") }, { series: four("b") }] }), []);
  const accented = compile({
    nodes: { c: { x: [0, 10, 20], chart: [{ series: four("a") }, { series: four("b") }] } },
    grid: ["c"],
    set: { "c.a1": { role: "accent" } },
  });
  // Panel 2 starts on the amber, since blue looks like the accent of panel 1.
  assert.match(accented.svg, /data-id="c.b1" class="series c1"/);
  assert.match(accented.svg, /data-id="c.a2" class="series muted/);
  // A threshold's warning color moves the amber last, and its label gives its value.
  const limited = compile({
    nodes: {
      c: {
        x: [0, 10, 20],
        chart: { unit: "MiB", thresholds: { limit: 150 }, series: { a: [1, 2, 3], b: [3, 2, 1] } },
      },
    },
    grid: ["c"],
  });
  assert.deepEqual(
    [...limited.svg.matchAll(/data-id="c.[ab]" class="series (c\d)"/g)].map((m) => m[1]),
    ["c2", "c3", "c2", "c3"],
  );
  assert.match(limited.svg, />limit 150 MiB</);
  // A series with a category holds that category's color, so no other series takes it.
  const sorted = compile({
    nodes: {
      c: { x: [0, 10, 20], chart: { series: { a: [1, 2, 3], b: [3, 2, 1], d: [2, 2, 2] } } },
    },
    grid: ["c"],
    set: { "c.a": { category: "load" } },
  });
  assert.deepEqual(
    [...sorted.svg.matchAll(/data-id="c.[abd]" class="series (c\d)"/g)].map((m) => m[1]),
    ["c1", "c2", "c3", "c1", "c2", "c3"],
  );
  // A threshold label just under bar values moves to a free end of its line, so they all show.
  const budget = compile({
    nodes: {
      b: {
        x: ["a", "b", "c", "d"],
        chart: { unit: "KiB", series: { n: [412, 409, 300, 301] }, thresholds: { budget: 400 } },
      },
    },
    grid: ["b"],
  }).svg;
  for (const v of ["412", "409", "300", "301"]) assert.match(budget, new RegExp(`>${v}<`));
  const at = (svg: string, text: string) =>
    Number(svg.match(new RegExp(`x="([\\d.]+)"[^>]*>${text}<`))?.[1]);
  assert.ok(at(budget, "budget 400 KiB") > at(budget, "409"));
  // A threshold line passing near a bar value breaks around it.
  const near = compile({
    nodes: { b: { x: ["a", "b"], chart: { series: { n: [380, 100] }, thresholds: { cap: 400 } } } },
    grid: ["b"],
  }).svg;
  assert.equal(
    near.match(/data-id="b.cap" class="threshold[^"]*"><path d="([^"]*)"/)?.[1].split("M").length,
    3,
  );
  // An event label goes left of its line when the right side would cross another event's line.
  const events = compile({
    nodes: {
      c: {
        x: { from: 0, to: 100, every: 1 },
        chart: { series: { a: Array.from({ length: 101 }, () => 1) } },
        marks: { "a long deploy label": 40, scale: 45 },
      },
    },
    grid: ["c"],
  }).svg;
  const eventX = (id: string) =>
    Number(events.match(new RegExp(`data-id="c.${id}"[^>]*><path d="M([\\d.]+)`))?.[1]);
  assert.ok(at(events, "a long deploy label") < eventX("a-long-deploy-label"));
  // A short range's label reaches past it; labels and nested ranges that would overlap take
  // more strip rows, and only what three rows cannot hold warns, with the room it needs.
  const ranges = (marks: object) =>
    compile({
      nodes: { c: { x: [0, 10, 20], chart: { series: { a: [1, 2, 3] } }, marks } },
      grid: ["c"],
    });
  const stripYs = (marks: object) =>
    [...ranges(marks).svg.matchAll(/class="strip[^"]*"[^>]*><path d="M[\d.]+ ([\d.]+)/g)].map(
      (m) => m[1],
    );
  assert.deepEqual(ranges({ "a long rollout label": [10, 10.5] }).diagnostics, []);
  assert.deepEqual(
    ranges({ "first rollout": [10, 10.2], "second rollout": [10.3, 10.5] }).diagnostics,
    [],
  );
  assert.equal(new Set(stripYs({ steady: [0, 20], fault: [5, 8] })).size, 2);
  assert.equal(new Set(stripYs({ warm: [0, 10], hot: [10, 20] })).size, 1);
  const crowded = ranges({
    "first long label": [10, 10.2],
    "second long label": [10.2, 10.4],
    "third long label": [10.4, 10.6],
    "fourth long label": [10.6, 10.8],
  }).diagnostics;
  assert.deepEqual(
    crowded.map((d) => d.code),
    ["label-fit"],
  );
  assert.match(
    crowded[0]?.message ?? "",
    /needs \d+ units, but only \d+ are free in the strip at 10\.6 to 10\.8, beside c\.\S+\. Shorten it to about \d+ characters/,
  );
  const nested = ranges({ p: [0, 20], q: [2, 18], r: [4, 16], s: [6, 14] }).diagnostics;
  assert.match(
    nested[0]?.message ?? "",
    /Ranges c\.p, c\.q, c\.r and c\.s overlap at 6, more than the 3 rows/,
  );
  const xs = (x: unknown[]) =>
    compile({ nodes: { c: { x, chart: { series: { a: x.map(() => 1) } } } }, grid: ["c"] });
  assert.match(xs([0, 10, 10]).diagnostics[0]?.message ?? "", /x value 3, 10, repeats value 2/);
  assert.match(
    xs([0, 10, 5]).diagnostics[0]?.message ?? "",
    /x value 3, 5, comes before value 2, 10/,
  );
  assert.match(
    xs([1797638400000, 1797638401000]).diagnostics[0]?.message ?? "",
    /Unix time in milliseconds/,
  );
});

test("a chart's marks, series, and ranges are elements that steps and set can name", () => {
  const result = compile({
    nodes: {
      c: {
        chart: {
          series: { "v1.34": [1, 2, 3], p99: { from: [0, 1, 2], to: [2, 3, 4] } },
          thresholds: { limit: 3.5 },
        },
        x: ["14:00:00", "14:00:30", "14:01:00"],
        marks: { "warm-up": ["14:00:00", "14:00:30"], deploy: "14:00:30" },
      },
    },
    grid: ["c"],
    set: { "c.v1-34": { role: "accent" }, "c.warm-up": { category: "setup" } },
    steps: [
      { focus: "c.warm-up", text: "Warm-up." },
      { focus: "c.deploy c.p99 c.limit", text: "Deploy." },
    ],
  });
  assert.deepEqual(result.diagnostics, []);
  // Focusing the chart leaves its ranges out, since their scrims would fade it.
  assert.deepEqual(result.groups.c, ["c.v1-34", "c.p99", "c.limit", "c.deploy"]);
  assert.match(result.svg, /data-id="c.warm-up" class="scrim/);
  assert.equal(result.scene?.charts[0]?.xLabels[1], "14:00:30");
  assert.equal(result.scene?.charts[0]?.panels[0]?.series[1]?.values[0], "0 – 2");
});

test("bars draw over any x, stack with their own values in the hover, and lines cross categories", () => {
  const result = compile({
    nodes: {
      b: {
        chart: {
          stack: true,
          series: { compile: [40, 42], link: [10, -5], trend: { y: [50, 37], as: "line" } },
        },
        x: ["v1", "v2"],
        marks: { "new linker": "v2" },
      },
      t: { chart: { as: "bar", series: { errors: [2, 28, 3] } }, x: ["14:00", "14:05", "14:10"] },
    },
    grid: ["b", "t"],
  });
  assert.deepEqual(result.diagnostics, []);
  const hover = result.scene?.charts[0]?.panels[0]?.series;
  assert.deepEqual(
    hover?.map((s) => s.values[1]),
    ["42", "-5", "37"],
  );
  // Each stacked bar's top (the last path: the legend swatch comes first). Link sits on
  // compile, and its negative part hangs below zero.
  const tops = (id: string) => {
    const re = new RegExp(`data-id="${id}" class="bars[^"]*"><path d="([^"]*)`, "g");
    const d = [...result.svg.matchAll(re)].at(-1)?.[1] ?? "";
    return [...d.matchAll(/M[\d.]+ ([\d.]+)/g)].map((m) => Number(m[1]));
  };
  const [under, link] = [tops("b.compile"), tops("b.link")];
  assert.ok((link[0] ?? 0) < (under[0] ?? 0) && (link[1] ?? 0) > (under[1] ?? 0));
  assert.match(result.svg, /data-id="t.errors" class="bars/);
  // An event over names sits between the bars, before its own slot.
  const ex = Number(
    /data-id="b.new-linker" class="event[^"]*"><path d="M([\d.]+)/.exec(result.svg)?.[1],
  );
  const bar =
    [...result.svg.matchAll(/data-id="b.compile" class="bars[^"]*"><path d="([^"]*)/g)].at(
      -1,
    )?.[1] ?? "";
  const [left, right] = [...bar.matchAll(/M([\d.]+) [\d.]+h([\d.]+)/g)].map((m) => [
    Number(m[1]),
    Number(m[1]) + Number(m[2]),
  ]);
  assert.ok(left && right && ex > (left[1] ?? 0) && ex < (right[0] ?? 0));
  // Bars stay thin however wide their slot.
  const widths = [...result.svg.matchAll(/class="bars[^"]*"><path d="([^"]*)/g)].flatMap((m) =>
    [...(m[1] ?? "").matchAll(/h([\d.]+)/g)].map((w) => Number(w[1])),
  );
  assert.ok(widths.length && widths.every((w) => w <= 24));
  // A stack over time fills its series, since lines do not add up; lines it cannot stack warn.
  const overTime = (as?: string) =>
    compile({
      nodes: {
        c: {
          chart: { stack: true, ...(as && { as }), series: { a: [1, 2], b: [3, 4] } },
          x: ["14:00", "14:05"],
        },
      },
      grid: ["c"],
    });
  assert.match(overTime().svg, /data-id="c.b" class="fill/);
  assert.deepEqual(overTime().diagnostics, []);
  assert.deepEqual(
    overTime("line").diagnostics.map((d) => d.code),
    ["chart-stack"],
  );
  // The padding around the bars gets no ticks before the first time.
  assert.doesNotMatch(result.svg, />13:5\d</);
});

test("charts read columns from data tables, joined on x, and explain what does not match", () => {
  const tables: Record<string, string> = {
    "artifact:a": "t,cpu,p99\n0,1.5,120\n10,,130\n20,2.5,NaN\n",
    "artifact:b": '{"t": 0, "cpu": 1}\n{"t": 15, "cpu": 2}\n',
  };
  const read = (doc: unknown) =>
    compileNext(JSON.stringify(doc), {
      ...lookups,
      data: (ref) =>
        ref in tables ? { text: tables[ref] as string } : { error: "is no artifact." },
    });
  const ok = read({
    nodes: {
      c: {
        chart: [
          { series: { a: "cpu", b: { data: "artifact:b", y: "cpu" } } },
          { series: { p99: "p99" } },
        ],
        data: "artifact:a",
        x: "t",
      },
    },
    grid: ["c"],
  });
  assert.deepEqual(ok.diagnostics, []);
  const hover = ok.scene?.charts[0];
  assert.deepEqual(hover?.xLabels, ["0", "10", "15", "20"]);
  assert.deepEqual(
    hover?.panels[0]?.series.map((s) => s.values),
    [
      ["1.5", "", "", "2.5"],
      ["1", "", "2", ""],
    ],
  );
  // Rows only one table has leave no gap in the other's line, which runs on to its next row;
  // a's empty cell at 10 is a gap.
  const b = [...ok.svg.matchAll(/data-id="c.b" class="series[^"]*"><path d="([^"]*)/g)];
  assert.match(b.at(-1)?.[1] ?? "", /^M[\d.]+ [\d.]+L/);
  const bad = read({
    nodes: {
      c: {
        chart: { series: { a: "cpus", b: { data: "artifact:x", y: "cpu" }, c: [1, 2] } },
        data: "artifact:a",
        x: "t",
      },
    },
    grid: ["c"],
  });
  assert.match(bad.diagnostics[0]?.message ?? "", /data "artifact:x" is no artifact/);
  const missing = read({
    nodes: { c: { chart: { series: { a: "cpus", c: [1, 2, 3] } }, data: "artifact:a", x: "t" } },
    grid: ["c"],
  });
  assert.deepEqual(
    missing.diagnostics.map((d) => d.message),
    [
      'c.a: data "artifact:a" has no column "cpus". Did you mean "cpu"? Its columns: "t", "cpu", "p99".',
      'c.c: "y" lists values, but "x" is a column, so series name columns too.',
    ],
  );
});

test("long series thin to a shared set of x values that keeps their peaks", () => {
  const n = 5000;
  const ys = Array.from({ length: n }, (_, i) => (i === 2500 ? 100 : Math.sin(i / 50)));
  const result = compile({
    nodes: {
      c: {
        chart: { series: { a: ys, b: ys.map((v, i) => (i % 1000 === 7 ? null : v / 2)) } },
        x: { from: 0, to: n - 1, every: 1 },
      },
    },
    grid: ["c"],
  });
  assert.deepEqual(result.diagnostics, []);
  const hover = result.scene?.charts[0];
  assert.ok((hover?.xs.length ?? n) < 1600);
  assert.ok(hover?.xLabels.includes("2500"));
  assert.ok(hover?.panels[0]?.series[1]?.values.includes(""));
});

test("many series thin to one budget, and their legend wraps or, with an accent, names it alone", () => {
  const n = 5000;
  const series = Object.fromEntries(
    Array.from({ length: 20 }, (_, k) => [
      `pod-with-a-long-name-${k}`,
      Array.from({ length: n }, (_, i) => Math.sin(i / (20 + k)) + (i === 4000 ? 9 : 0)),
    ]),
  );
  const pods = (set = {}) =>
    compile({
      nodes: { c: { chart: { series }, x: { from: 0, to: n - 1, every: 1 } } },
      grid: ["c"],
      set,
    });
  const swatchRows = (svg: string) =>
    new Set(
      [
        ...svg.matchAll(/class="series[^"]*"[^>]*>(?:<rect[^>]*>)?<path d="M[\d.]+ ([\d.]+)h14"/g),
      ].map((m) => m[1]),
    );
  const accented = pods({ "c.pod-with-a-long-name-0": { role: "accent" } });
  assert.deepEqual(accented.diagnostics, []);
  const hover = accented.scene?.charts[0];
  assert.ok((hover?.xs.length ?? n) <= 800);
  assert.ok(hover?.xLabels.includes("4000"));
  assert.match(accented.svg, />19 others</);
  assert.equal(swatchRows(accented.svg).size, 1);
  // Without an accent every series is named, on rows that keep the chart's width.
  const plain = pods();
  assert.ok(swatchRows(plain.svg).size > 1);
  assert.match(plain.svg, /viewBox="-16 -16 89\d/);
});

test("a legend entry holds its category's elements and what its enclosures hold", () => {
  const doc = {
    nodes: {
      a: { box: "A", category: "Edge" },
      b: "B",
      c: { box: "C", category: "Edge" },
      d: "D",
      x: "X",
      inner: { group: ["x"], title: "Inner", category: "Edge" },
      net: { group: ["b c", "d inner"], title: "Network", category: "Core" },
    },
    grid: ["a net"],
    edges: ["a -> b", "b -> d"],
    set: { "a->b": { category: "Edge" } },
  };
  const { diagram } = compileSvgDiagram(JSON.stringify(doc), lookups);
  const legend = diagram?.legend.map((ids) => ids.toSorted());
  // Entries go in color order, as the SVG numbers them.
  const entries = [...(diagram?.svg ?? "").matchAll(/data-legend="(\d)".*?>(Edge|Core)</g)];
  const named = Object.fromEntries(entries.map((m) => [m[2], legend?.[Number(m[1])]]));
  assert.deepEqual(named, {
    Edge: ["a", "a->b", "c", "inner", "x"],
    Core: ["b", "b->d", "d", "net"],
  });
});

test("a chart's legend entry holds its series and the limits, numbered after the categories", () => {
  const names = Array.from({ length: 8 }, (_, i) => `s${i}`);
  const doc = {
    nodes: {
      a: { box: "A", category: "Edge" },
      c: {
        chart: {
          series: Object.fromEntries(names.map((name, i) => [name, [i, i + 1]])),
          thresholds: { limit: 5 },
        },
        x: [1, 2],
      },
    },
    grid: ["a", "c"],
    set: { "c.s0": { role: "accent" } },
  };
  const { diagram } = compileSvgDiagram(JSON.stringify(doc), lookups);
  assert.deepEqual(diagram?.legend, [
    ["a"],
    ["c.s0", "c.limit"],
    [...names.slice(1).map((name) => `c.${name}`), "c.limit"],
  ]);
  assert.match(diagram?.svg ?? "", /data-id="c.s0" class="[^"]*" data-legend="1"/);
  assert.match(diagram?.svg ?? "", /data-legend="2".*?>7 others</);
});

test("text keeps its indentation, which SVG would drop", () => {
  const { svg } = compile({ nodes: { t: { text: "a:\n  b:  1", mono: true } } });
  assert.match(svg, />\u00a0\u00a0b:\u00a0\u00a01</);
});

test("an arrow ends at the outermost copy of a stack, where its head shows", () => {
  const tip = (replicas: number) => {
    const nodes = { a: { box: "A", width: 80, replicas }, b: "B" };
    const { svg } = compile({ nodes, grid: ["a b"], edges: ["b -> a"] });
    return Number(/class="head" points="([\d.]+)/.exec(svg)?.[1]);
  };
  assert.equal(tip(3) - tip(1), 10);
});

test("an edge between two members of a group stays inside its border", () => {
  const { scene } = compile({
    nodes: {
      g: { group: ["a b c", "d e f"], title: "Backend" },
      a: "Gateway",
      b: "Orders",
      c: "Billing",
      d: "Auth",
      e: "Events",
      f: { cylinder: "Store" },
    },
    grid: ["g"],
    edges: ["a -> b: create", "b -> c: charge", "a -> d", "b -> e", "c -> f", "a -> f: read"],
  });
  assert.ok(scene?.frames[0]);
  const { x, y, w, h } = scene.frames[0].rect;
  for (const p of scene.wires.flatMap((wire) => wire.points))
    assert.ok(p.x > x && p.x < x + w && p.y > y && p.y < y + h, JSON.stringify(p));
});

test("a label beside a slanted line does not cover it", () => {
  const { scene } = compile({
    nodes: { a: "Client", b: "Server" },
    grid: ["a .", ". b"],
    edges: ["a -> b: request"],
    set: { "a->b": { route: "straight" } },
  });
  const wire = scene?.wires[0];
  assert.ok(wire?.label);
  const [p, q] = wire.points as [Vec, Vec];
  assert.ok(!segmentHits(p, q, wire.label.rect));
});

test("opposite edges meet the sides of their boxes steeply, away from the corners", () => {
  const { scene } = compile({
    nodes: { a: "Pending", b: "Paid" },
    grid: ["a b"],
    gap: 100,
    same: true,
    edges: ["a -> b: capture", "b -> a: again"],
  });
  assert.equal(scene?.wires.length, 2);
  for (const { points } of scene.wires) {
    const [, ctl, q] = points as [Vec, Vec, Vec];
    assert.ok(Math.abs(q.y - ctl.y) > 0.7 * Math.abs(q.x - ctl.x), JSON.stringify(points));
  }
});
