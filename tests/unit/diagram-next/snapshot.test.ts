/**
 * The SVG of every guide example and a few edge cases, compared with the stored copy so a refactor that moves
 * anything shows up. After an intended change, run with UPDATE_SNAPSHOTS=1 to store the new SVGs.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { compileNext } from "../../../src/diagram-next/compile.ts";
import type { Lookups } from "../../../src/diagram-next/types.ts";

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
const file = new URL("guide-svgs.json", import.meta.url);

/** Documents for what the guide examples leave out: loops, curves, labels, notes, flows, rulers. */
const extra = [
  {
    nodes: { a: "Alpha", b: "Beta", c: { cylinder: "Store" }, d: "Delta", g: { group: ["c d"] } },
    grid: ["a b", "g g"],
    edges: ["a -> b: call", "b -> a: reply", "a -> a: retry", "b -> d: write", "a -> c"],
    set: { "a->a": { loop: "left" }, "b->d": { route: "hv", role: "accent" } },
  },
  {
    nodes: {
      s: {
        sequence: ["api", "db"],
        numbered: true,
        do: [
          "api -> api: check",
          "api ->> db: log",
          "note api, db: shared",
          { opt: ["db ..>> api: ok"] },
        ],
      },
    },
    set: { "note-shared": { role: "warning" } },
  },
  {
    nodes: {
      t: {
        timeline: { Work: ["w1", "w2"] },
        do: ["w1 0-2: a", "w1 2-4 ready: b", "w2 1-3 = x", "w2 @4: done", "w1@2 ..> w2@2: read"],
        step: 1,
      },
    },
  },
  { nodes: { t: { tree: { Root: ["yes: Left", { "no: Right": ["Leaf"] }] }, edge: "<-" } } },
  {
    nodes: {
      r: {
        record: ["ver:4 | ihl:4 | tos:8", "length:16"],
        columns: 16,
        ruler: { top: { every: 4 } },
      },
      m: { marks: { k: "beta", l: { lines: [2, 3] } }, text: "alpha beta\ngamma\ndelta" },
    },
    grid: ["r m"],
  },
  {
    nodes: {
      a: { tree: { Root: ["A", { B: ["B1", "B2"] }] }, layout: "right" },
      b: { tree: { Hub: ["L1", "L2", "R1", "R2"] }, layout: "both" },
      c: { tree: { src: [{ lib: ["a.ts", "b.ts"] }, "main.ts"] }, layout: "indent", mono: true },
    },
    grid: ["a b", "c"],
  },
  {
    nodes: {
      r: {
        record: ["a:8", "b:4 | c:4"],
        columns: 8,
        ruler: { top: { from: "msb" }, left: { step: 4 } },
      },
      s: { sequence: ["x", "y"], do: ["x -> y: go", "y ..>> x: back"] },
      g: { group: ["s"], title: "Wrapped" },
    },
    grid: ["r g"],
    set: { "r.a": { pin: 1, category: "Header" }, "r.c": { role: "warning" } },
  },
  {
    nodes: {
      s: { start: "Begin" },
      w: { box: "Workers", replicas: 3, category: "Compute" },
      d: { cylinder: "Data", category: "Storage" },
      e: { end: "Done", labelSide: "bottom" },
    },
    grid: ["s w d e"],
    edges: ["s -> w", "w -> d: store", "d -> e"],
  },
  {
    nodes: {
      a: { box: "[Orders API](https://example.com/orders)", sub: "see [runbook](docs/run.md)" },
      s: { sequence: ["web", "db"], do: ["web -> db: [query](#q)", "note db: [schema](db.md)"] },
      m: { marks: { k: "beta" }, text: "[alpha](a.md) beta" },
    },
    grid: ["a m", "s s"],
    edges: ["a -> m: [ref](#r)"],
  },
];

test("guide examples and edge cases render the stored SVGs", () => {
  const guide = readFileSync(
    new URL("../../../src/server/prompts/guides/agent-diagram.mdx", import.meta.url),
    "utf8",
  );
  const docs = [...guide.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => {
    const doc = JSON.parse(m[1] as string);
    return doc.nodes ? doc : { nodes: doc };
  });
  const results = [...docs, ...extra].map((doc) => compileNext(JSON.stringify(doc), lookups));
  for (const [i, r] of results.entries()) assert.deepEqual(r.diagnostics, [], `document ${i + 1}`);
  const svgs = results.map((r) => r.svg);
  if (process.env.UPDATE_SNAPSHOTS || !existsSync(file)) {
    writeFileSync(file, `${JSON.stringify(svgs, null, 2)}\n`);
    return;
  }
  const stored = JSON.parse(readFileSync(file, "utf8")) as string[];
  assert.equal(svgs.length, stored.length, "the number of documents changed");
  for (const [i, svg] of svgs.entries()) assert.equal(svg, stored[i], `document ${i + 1} changed`);
});
