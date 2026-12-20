/**
 * `compileNext`: a JSON diagram source to an SVG and its diagnostics. Parse → lay out the root
 * grid (kinds lay out their nodes) → route edges → check → render. Pure: text widths and icons
 * come in through `lookups`.
 */

import type { TextGlyphs } from "../figure/picture.ts";
import { checkScene } from "./checks.ts";
import { Context, type Json, type Kind } from "./context.ts";
import { gridBox, groupKind } from "./grid.ts";
import { chartKind } from "./kinds/chart.ts";
import { markedTextKind } from "./kinds/marked-text.ts";
import { recordKind } from "./kinds/record.ts";
import { sequenceKind } from "./kinds/sequence.ts";
import { laneKind, timelineKind } from "./kinds/timeline.ts";
import { treeKind } from "./kinds/tree.ts";
import { renderScene } from "./render.ts";
import { routeEdges } from "./route.ts";
import { parseSource } from "./source-json.ts";
import { checkWalkthrough, readWalkthrough, type Walkthrough } from "./steps.ts";
import type { Paint } from "./style.ts";
import { type Diagnostic, emptyScene, type Lookups, type Scene, type TextLine } from "./types.ts";

/** Every composite node kind, by the key that names it in a node object. */
export const kinds: Record<string, Kind> = {
  group: groupKind,
  sequence: sequenceKind,
  timeline: timelineKind,
  lane: laneKind,
  tree: treeKind,
  record: recordKind,
  // Before marked text, since a chart takes a "marks" option too.
  chart: chartKind,
  marks: markedTextKind,
};

const rootKeys = ["nodes", "grid", "edges", "set", "gap", "align", "same", "steps", "build"];

export interface CompileOptions {
  /** What to paint with; `lightPaint` by default. */
  paint?: Paint;
  /** Paint for a viewer in dark mode, in the same SVG; a PNG renderer ignores it. */
  darkPaint?: Paint;
  glyphs?: { place: TextGlyphs; width: (line: TextLine) => number };
  /** Try grid swaps that remove crossings, for the crossing warning. On by default; off, crossings go unreported. */
  suggest?: boolean;
}

export interface CompileResult {
  ok: boolean;
  svg: string;
  width: number;
  height: number;
  diagnostics: Diagnostic[];
  /** Every element id, for steps to focus. */
  ids: string[];
  /** Group id to the ids it holds. */
  groups: Record<string, string[]>;
  /** Edge id to the two elements it joins, for edges that follow their ends. */
  ends: Record<string, [string, string]>;
  /** The steps and whether the figure grows with them; no steps when the source did not parse. */
  walkthrough: Walkthrough;
  /** The laid-out scene, for tools that inspect geometry; undefined when the source did not parse. */
  scene?: Scene;
}

/** Compile a source; a source that does not parse gives `ok: false` and no picture. */
export function compileNext(
  source: string,
  lookups: Lookups,
  options: CompileOptions = {},
): CompileResult {
  const parsed = parseSource(source);
  if (typeof parsed === "string")
    return {
      ok: false,
      svg: "",
      width: 0,
      height: 0,
      diagnostics: [{ severity: "error", code: "json", message: parsed, ids: [] }],
      ids: [],
      groups: {},
      ends: {},
      walkthrough: { steps: [], build: false },
    };
  const { scene, ctx, area } = layout(parsed, lookups);
  checkScene(
    scene,
    ctx,
    area,
    parsed,
    options.suggest === false
      ? undefined
      : (doc) => {
          // A swap that breaks the document (such as a span) is no fix.
          const tried = layout(doc, lookups);
          return tried.ctx.diagnostics.some((d) => d.severity === "error")
            ? undefined
            : tried.scene;
        },
  );
  const { svg, width, height } = renderScene(scene, area, {
    icons: lookups.icons.body,
    categories: ctx.categories,
    width: (l) => ctx.ts.width(l.text, l),
    ...(options.paint && { paint: options.paint }),
    ...(options.darkPaint && { darkPaint: options.darkPaint }),
    ...(options.glyphs && { glyphs: options.glyphs }),
  });
  const ids = [
    ...new Set([
      ...ctx.ids.keys(),
      ...scene.shapes.map((s) => s.id),
      ...scene.wires.map((w) => w.id),
      ...scene.frames.map((f) => f.id),
    ]),
  ];
  const ends: Record<string, [string, string]> = {};
  for (const w of scene.wires) if (w.ends) ends[w.id] = w.ends;
  const walkthrough = readWalkthrough(parsed, ctx);
  checkWalkthrough(walkthrough, scene, ids, ends, ctx);
  return {
    ok: !ctx.diagnostics.some((d) => d.severity === "error"),
    svg,
    width,
    height,
    diagnostics: ctx.diagnostics,
    ids,
    groups: scene.groups,
    ends,
    walkthrough,
    scene,
  };
}

/** Lay out and route a parsed document. Pure, so checks can rerun it on a changed document. */
export function layout(
  doc: Json,
  lookups: Lookups,
): { scene: Scene; ctx: Context; area: { x: number; y: number; w: number; h: number } } {
  const ctx = new Context(doc, lookups, kinds);
  ctx.checkKeys(doc, rootKeys, "the document");
  const spec: Json = { ...doc };
  if (spec.grid === undefined) {
    const ids = Object.keys(ctx.object(doc.nodes, "nodes") ?? {});
    spec.grid = [ids.join(" ")];
    if (ids.length > 4)
      ctx.warn(
        "no-grid",
        'No grid, so every node is in one row. Add "grid": ["a b", "c d"] to arrange them.',
      );
  }
  const root = gridBox("root", spec, ctx);
  const scene = emptyScene();
  root.place(scene, 0, 0);
  for (const id of ctx.unplaced())
    ctx.warn(
      "unplaced",
      `"${id}" is in nodes but in no grid, group, or kind; it is not drawn. Add it to a grid row.`,
      [id],
    );
  routeEdges(scene, ctx.edges, ctx);
  return { scene, ctx, area: { x: 0, y: 0, w: root.w, h: root.h } };
}
