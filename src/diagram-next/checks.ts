/**
 * Checks over a routed scene, each reported with the change that fixes it. For crossings the
 * compiler tries swapping neighbors in each grid row and names the swap that removes the most.
 */
import type { Context, Json } from "./context.ts";
import { inflate, intersect, overlaps, segmentHits } from "./geom.ts";
import { blocksEdges } from "./shapes.ts";
import { readingWidth } from "./style.ts";
import { linkRuns } from "./text.ts";
import type { Rect, Scene, Shape, Vec, Wire } from "./types.ts";

/** An edge leg closer than this to an enclosure side, along it, reads as part of the outline. */
const hugGap = 12;
/** How far a leg must run beside a side before it reads as part of it. */
const hugLength = 24;

/** Is `s` the edge end `end`, the record it belongs to, or a sibling member of that record? */
const isEnd = (s: Shape, end: string | undefined) =>
  s.id === end || s.parent === end?.split(".")[0] || !!end?.startsWith(`${s.id}.`);
const maxTries = 40;

/**
 * Adds layout warnings to `ctx`, and an error for a figure empty outside its steps: a figure too wide to read, edges through shapes or along an
 * enclosure's outline, crowded or overlapping labels, links that are not drawn as links, unknown `set` ids, and crossings that a grid swap removes. `relayout`
 * lays out a changed document for trying swaps; it returns undefined when the swap breaks it.
 * Without `relayout`, no swaps are tried and crossings are not reported.
 */
export function checkScene(
  scene: Scene,
  ctx: Context,
  area: Rect,
  doc: Json,
  relayout: ((doc: Json) => Scene | undefined) | undefined,
) {
  if (area.w > readingWidth)
    ctx.warn(
      "too-wide",
      `The figure is ${Math.round(area.w)} units wide, over ${readingWidth}. Move cells from the widest grid row to a new row, or narrow gaps.`,
    );
  const shapes = scene.shapes.filter((s) => s.id && !s.parent);
  if (shapes.length && shapes.every((s) => s.stepOnly))
    ctx.error(
      "all-step-only",
      "Every shape is stepOnly, so the figure is empty outside its steps. Use stepOnly only for callouts or notes that belong to one step; to reveal shapes step by step, use build on <Diagram>.",
    );
  const solid = scene.shapes.filter(blocksEdges);
  for (const w of scene.wires) {
    const [from, to] = w.ends ?? [];
    for (const s of solid) {
      if (isEnd(s, from) || isEnd(s, to)) continue;
      if (legs(w).some(([p, q]) => segmentHits(p, q, inset(s.rect)))) {
        const spec = ctx.edges.find((e) => e.id === w.id);
        const forced = [spec?.exit && `exit: ${spec.exit}`, spec?.enter && `enter: ${spec.enter}`]
          .filter(Boolean)
          .join(", ");
        const fix = forced
          ? ` because set forces its ${forced}. Remove those, or pick sides that face away from ${s.id}.`
          : `. Move ${s.id} out of its way in the grid, or give the edge a "route" in set.`;
        ctx.warn("edge-through-shape", `Edge ${w.id} passes through ${s.id}${fix}`, [w.id, s.id]);
        break;
      }
    }
    const hug = hugsFrame(w, scene);
    if (hug)
      ctx.warn(
        "edge-hugs-frame",
        `Edge ${w.id} runs ${Math.round(hug.gap)} units from the ${hug.side} side of ${hug.frame} for ${Math.round(hug.length)} units, so it reads as part of the outline. In the grid, move ${w.ends?.join(" or ") ?? "an end"} to another column, or span one of them over two cells, so the edge clears the outline.`,
        [w.id, hug.frame],
      );
    if (w.label) {
      const hit = solid.find((s) => overlaps(w.label?.rect as Rect, s.rect));
      if (hit)
        ctx.warn(
          "crowded-label",
          `The label of ${w.id} overlaps ${hit.id}. Shorten it, or widen the gap ("gap": [120, 80]).`,
          [w.id, hit.id],
        );
    }
  }
  for (let i = 0; i < solid.length; i++)
    for (let j = i + 1; j < solid.length; j++) {
      const [a, b] = [solid[i], solid[j]];
      if (!a || !b || a.parent || b.parent) continue;
      if (overlaps(inset(a.rect), inset(b.rect)))
        ctx.warn("overlap", `${a.id} overlaps ${b.id}. Give them separate grid cells.`, [
          a.id,
          b.id,
        ]);
    }
  const texts: ReadonlyArray<readonly [string | undefined, string | undefined]> = [
    ...scene.shapes.flatMap((s) => s.lines.map((l) => [s.id, l.text] as const)),
    ...scene.wires.map((w) => [w.id, w.label?.text] as const),
    ...scene.frames.flatMap((f) =>
      [f.title, ...(f.dividers ?? []).map((d) => d.label)].map((t) => [f.id, t] as const),
    ),
    ...scene.decos.flatMap((d) => (d.lines ?? []).map((l) => [d.id, l.text] as const)),
    ...scene.texts.map((l) => [undefined, l.text] as const),
  ];
  for (const [id, text] of texts)
    for (const r of text ? linkRuns(text) : [])
      if (r.unsafe)
        ctx.warn(
          "link",
          `"${r.text}" links to "${r.unsafe}", which is drawn as plain text: a link is http, https, mailto, or a relative path.`,
          id ? [id] : [],
        );
  const known = new Set([...ctx.ids.keys(), ...scene.shapes.map((s) => s.id)]);
  for (const w of scene.wires) known.add(w.id);
  for (const key of Object.keys(ctx.object(doc.set, "set") ?? {}))
    for (const id of key.split(/[\s,]+/).filter(Boolean))
      if (!known.has(id))
        ctx.warn("unknown-id", `set names "${id}", which is no element.${ctx.near(id, known)}`, [
          id,
        ]);

  if (!relayout) return;
  const crossings = countCrossings(scene.wires);
  // Only a crossing that a grid swap removes is reported: the router already avoids the rest
  // where a detour is short, and an unfixable warning only costs a round.
  const swap = crossings.count > 0 ? bestSwap(doc, crossings.count, relayout) : undefined;
  if (swap) {
    const fix = ` Swap "${swap.a}" and "${swap.b}" in ${swap.where} to remove ${swap.gain}.`;
    ctx.warn(
      "crossing",
      `${crossings.count} edge crossing${crossings.count > 1 ? "s" : ""}: ${crossings.pairs.slice(0, 3).join(", ")}.${fix}`,
      crossings.ids,
    );
  }
}

const inset = (r: Rect): Rect => inflate(r, -2);

/** The first enclosure or fragment side that a straight leg of `w` runs close beside. */
function hugsFrame(w: Wire, scene: Scene) {
  if (w.curve) return undefined;
  for (const [p, q] of legs(w)) {
    const vertical = Math.abs(p.x - q.x) < 0.5;
    if (!vertical && Math.abs(p.y - q.y) >= 0.5) continue;
    for (const f of scene.frames) {
      const r = f.rect;
      const sides = vertical
        ? [
            { side: "left", at: r.x },
            { side: "right", at: r.x + r.w },
          ]
        : [
            { side: "top", at: r.y },
            { side: "bottom", at: r.y + r.h },
          ];
      const [lo, hi] = vertical ? [r.y, r.y + r.h] : [r.x, r.x + r.w];
      const [a, b] = vertical ? [p.y, q.y] : [p.x, q.x];
      const length = Math.min(hi, Math.max(a, b)) - Math.max(lo, Math.min(a, b));
      if (length < hugLength) continue;
      for (const { side, at } of sides) {
        const gap = Math.abs((vertical ? p.x : p.y) - at);
        if (gap < hugGap) return { frame: f.id, side, gap, length };
      }
    }
  }
  return undefined;
}
/** A wire's straight legs; a curve as eight chords along it. */
function legs(w: Wire): Array<[Vec, Vec]> {
  const pts = w.curve ? curvePoints(w.points as [Vec, Vec, Vec], 8) : w.points;
  return pts.slice(1).map((q, i) => [pts[i] as Vec, q]);
}

/** `n + 1` points along the quadratic curve from `p` through control `c` to `q`. */
function curvePoints([p, c, q]: [Vec, Vec, Vec], n: number): Vec[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    const [a, b, d] = [(1 - t) ** 2, 2 * t * (1 - t), t * t];
    return { x: a * p.x + b * c.x + d * q.x, y: a * p.y + b * c.y + d * q.y };
  });
}

function countCrossings(wires: Wire[]) {
  let count = 0;
  const pairs: string[] = [];
  const ids = new Set<string>();
  for (let i = 0; i < wires.length; i++)
    for (let j = i + 1; j < wires.length; j++) {
      const a = wires[i] as Wire;
      const b = wires[j] as Wire;
      const shared = a.ends?.some((end) => b.ends?.includes(end));
      if (shared) continue;
      if (legs(a).some(([p, q]) => legs(b).some(([r, s]) => strictCross(p, q, r, s)))) {
        count++;
        pairs.push(`${a.id} × ${b.id}`);
        ids.add(a.id).add(b.id);
      }
    }
  return { count, pairs, ids: [...ids] };
}

function strictCross(p: Vec, q: Vec, r: Vec, s: Vec): boolean {
  const t = intersect(p, q, r, s);
  return t !== undefined && t > 0.01 && t < 0.99;
}

/** Try each swap of neighbors in each grid row; return the one that removes the most crossings. */
function bestSwap(doc: Json, now: number, relayout: (doc: Json) => Scene | undefined) {
  const grids: Array<{ where: string; rows: string[]; put: (rows: string[]) => Json }> = [];
  if (Array.isArray(doc.grid))
    grids.push({
      where: "grid",
      rows: doc.grid as string[],
      put: (rows) => ({ ...doc, grid: rows }),
    });
  const nodes = (doc.nodes ?? {}) as Json;
  for (const [id, node] of Object.entries(nodes)) {
    const g = (node as Json)?.group;
    if (Array.isArray(g))
      grids.push({
        where: `group ${id}`,
        rows: g as string[],
        put: (rows) => ({ ...doc, nodes: { ...nodes, [id]: { ...(node as Json), group: rows } } }),
      });
  }
  let best: { a: string; b: string; where: string; gain: number } | undefined;
  let tries = 0;
  for (const g of grids)
    g.rows.forEach((row, r) => {
      const cells = row.trim().split(/\s+/);
      for (let i = 0; i + 1 < cells.length && tries < maxTries; i++) {
        const [a, b] = [cells[i] as string, cells[i + 1] as string];
        if (a === b) continue;
        tries++;
        const swapped = [...cells];
        [swapped[i], swapped[i + 1]] = [b, a];
        const rows = g.rows.map((x, k) => (k === r ? swapped.join(" ") : x));
        const scene = relayout(g.put(rows));
        if (!scene) continue;
        const after = countCrossings(scene.wires).count;
        if (now - after > (best?.gain ?? 0))
          best = { a, b, where: `${g.where} row ${r + 1}`, gain: now - after };
      }
    });
  return best;
}
