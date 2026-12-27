/**
 * `compileNext`: a JSON diagram source to an SVG and its diagnostics. Parse → lay out the root
 * grid (kinds lay out their nodes) → route edges → check → render. Pure: text widths and icons
 * come in through `lookups`.
 */

import type { TextGlyphs } from "../figure/picture.ts";
import { checkScene } from "./checks.ts";
import { Context, type EdgeSpec, type Json, type Kind, type Lanes } from "./context.ts";
import { holds } from "./edge-ends.ts";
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
import {
  type Diagnostic,
  emptyScene,
  type Lookups,
  type Rect,
  type Scene,
  type Side,
  type TextLine,
} from "./types.ts";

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
}

export interface CompileResult {
  ok: boolean;
  svg: string;
  /** Where the picture's top left is in the scene. */
  origin: { x: number; y: number };
  width: number;
  height: number;
  diagnostics: Diagnostic[];
  /** Every element id, for steps to focus. */
  ids: string[];
  /** Group id to the ids it holds. */
  groups: Record<string, string[]>;
  /** Edge id to the two elements it joins, for edges that follow their ends. */
  ends: Record<string, [string, string]>;
  /** The edges between nodes with their options, for `routeAgain`. */
  edges: EdgeSpec[];
  /** The categories in the legend, in color order. */
  categories: string[];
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
      origin: { x: 0, y: 0 },
      width: 0,
      height: 0,
      diagnostics: [{ severity: "error", code: "json", message: parsed, ids: [] }],
      ids: [],
      groups: {},
      ends: {},
      edges: [],
      categories: [],
      walkthrough: { steps: [], build: false },
    };
  const { scene, ctx, area } = layout(parsed, lookups);
  checkScene(scene, ctx, area, parsed);
  const { svg, x, y, width, height } = renderScene(scene, area, {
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
    origin: { x, y },
    width,
    height,
    diagnostics: ctx.diagnostics,
    ids,
    groups: scene.groups,
    ends,
    edges: ctx.edges,
    categories: ctx.categories.slice(0, 4),
    walkthrough,
    scene,
  };
}

interface Layout {
  scene: Scene;
  ctx: Context;
  area: Rect;
}

/**
 * Lay out and route a parsed document. When an edge leaves a group that holds both its ends, the
 * group gets room for it on that side, and all is laid out once more.
 */
export function layout(doc: Json, lookups: Lookups): Layout {
  const first = layoutWith(doc, lookups, new Map());
  const { count, lanes } = leaving(first);
  if (!count) return first;
  const second = layoutWith(doc, lookups, lanes);
  return leaving(second).count < count ? second : first;
}

/** How often an edge leaves a drawn group that holds both its ends, and on which sides. */
function leaving({ scene, ctx }: Layout): { count: number; lanes: Lanes } {
  const lanes = new Map<string, Set<Side>>();
  let count = 0;
  for (const { id, rect } of scene.frames) {
    if (!ctx.isGroup(id)) continue;
    for (const { ends, points } of scene.wires) {
      if (!ends?.every((end) => holds(scene, id, end))) continue;
      const sides = (["top", "right", "bottom", "left"] as const).filter((side) =>
        points.some(({ x, y }) =>
          side === "top"
            ? y < rect.y
            : side === "bottom"
              ? y > rect.y + rect.h
              : side === "left"
                ? x < rect.x
                : x > rect.x + rect.w,
        ),
      );
      if (sides.length) count++;
      for (const side of sides) lanes.set(id, (lanes.get(id) ?? new Set()).add(side));
    }
  }
  return { count, lanes };
}

function layoutWith(doc: Json, lookups: Lookups, lanes: Lanes): Layout {
  const ctx = new Context(doc, lookups, kinds, lanes);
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
