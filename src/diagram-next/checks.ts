/**
 * Checks over a routed scene, each reported with the change that fixes it. Edges that go around a
 * node or cross are reported for the author to rearrange, since only they know the reading order.
 */
import type { Context, Json } from "./context.ts";
import { center, inflate, intersect, overlaps, segmentHits } from "./geom.ts";
import { clearance } from "./route.ts";
import { blocksEdges } from "./shapes.ts";
import { layout, readingWidth } from "./style.ts";
import { linkRuns } from "./text.ts";
import type { Rect, Scene, Shape, Vec, Wire } from "./types.ts";

/** An edge leg closer than this to an enclosure side, along it, reads as part of the outline. */
const hugGap = 12;
/** How far a leg must run beside a side before it reads as part of it. */
const hugLength = 24;

/** Is `s` the edge end `end`, the record it belongs to, or a sibling member of that record? */
const isEnd = (s: Shape, end: string | undefined) =>
  s.id === end || s.parent === end?.split(".")[0] || !!end?.startsWith(`${s.id}.`);
/** How many edges a detour or crossing warning names. */
const maxNamed = 3;

/**
 * How to make a too wide figure narrower: its widest grid row with what takes the most room in it.
 * Gaps grow to fit edge labels, so a smaller `gap` seldom helps, and a label that fits in the
 * default gap takes no room of its own.
 */
function narrowingHint(scene: Scene, doc: Json): string {
  const widths = new Map([...scene.frames, ...scene.shapes].map((s) => [s.id, s.rect.w]));
  const nodes = (doc.nodes ?? {}) as Record<string, { group?: unknown } | string | undefined>;
  const groupOf = (id: string) => {
    const node = nodes[id];
    return typeof node === "object" ? node?.group : undefined;
  };
  const widestRow = (grid: unknown): { row: string; ids: string[] } | undefined => {
    const rows = (Array.isArray(grid) ? grid : [])
      .filter((row) => typeof row === "string")
      .map((row) => {
        const ids = [...new Set(row.split(/\s+/))]
          .filter((id) => widths.has(id) || groupOf(id))
          .sort((a, b) => (widths.get(b) ?? 0) - (widths.get(a) ?? 0));
        return { row, ids, w: ids.reduce((sum, id) => sum + (widths.get(id) ?? 0), 0) };
      })
      .sort((a, b) => b.w - a.w);
    const row = rows[0];
    // The room in a group goes to its own widest row.
    const inner = row?.ids[0] && widestRow(groupOf(row.ids[0]));
    return inner || (row?.ids.length ? row : undefined);
  };
  const widest = widestRow(doc.grid);
  if (!widest) return "Split it into two figures, or shorten its longest labels.";
  const largest = widest.ids
    .slice(0, 2)
    .map((id) => `"${id}" (${Math.round(widths.get(id) ?? 0)})`);
  const label = scene.wires
    .filter(
      (w) =>
        (w.label?.rect.w ?? 0) > layout.grid.gap[0] &&
        w.ends?.every((end) => widest.ids.includes(end)),
    )
    .map((w) => w.label)
    .sort((a, b) => (b?.rect.w ?? 0) - (a?.rect.w ?? 0))[0];
  const edge = label ? ` and the edge label "${label.text}" (${Math.round(label.rect.w)})` : "";
  return `In its widest grid row, "${widest.row}", the most room goes to ${largest.join(", ")}${edge}. Move a cell to another row, or shorten those labels.`;
}

/**
 * Adds layout warnings to `ctx`, and an error for a figure empty outside its steps: a figure too
 * wide to read, edges through shapes, around nodes, across each other, or along an enclosure's
 * outline, crowded or overlapping labels, links that are not drawn as links, and unknown `set` ids.
 */
export function checkScene(scene: Scene, ctx: Context, area: Rect, doc: Json) {
  if (area.w > readingWidth)
    ctx.warn(
      "too-wide",
      `The figure is ${Math.round(area.w)} units wide, ${Math.ceil(area.w - readingWidth)} over the limit of ${readingWidth}. ${narrowingHint(scene, doc)}`,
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

  const around = detours(scene);
  if (around.length) {
    const named = around.slice(0, maxNamed);
    const more = around.length > maxNamed ? `, and ${around.length - maxNamed} more` : "";
    const within =
      "In the grid, put the ends of each edge in neighboring cells, or move what is between them.";
    // Moving whole enclosures side by side only trades the detour for a figure too wide to read.
    const across =
      "Reorder the cells inside each enclosure, not the enclosures, so that connected nodes face each other.";
    const kinds = new Set(around.map((d) => d.acrossEnclosures));
    const fix = [kinds.has(false) && within, kinds.has(true) && across].filter(Boolean).join(" ");
    ctx.warn(
      "detour",
      `${named.map((d) => `${d.edge} goes around ${d.around.join(" and ")}`).join(", ")}${more}. ${fix}`,
      around.flatMap((d) => [d.edge, ...d.around]),
    );
  }
  const crossings = crossingsOf(scene.wires);
  if (crossings.length) {
    const named = crossings.slice(0, maxNamed).map(([a, b]) => `${a} crosses ${b}`);
    const more = crossings.length > maxNamed ? `, and ${crossings.length - maxNamed} more` : "";
    ctx.warn(
      "crossing",
      `${named.join(", ")}${more}. Move their ends in the grid so the edges part.`,
      [...new Set(crossings.flat())],
    );
  }
}

interface Detour {
  edge: string;
  around: string[];
  /** Whether an enclosure holds only one of its ends. */
  acrossEnclosures: boolean;
}

/**
 * The edges that bend at least twice to get around something on the direct line between their ends,
 * each with the ids of what is there: nodes, or else the edges it would cross, when it leaves the
 * area its ends span to avoid them. An end's own record does not count.
 */
function detours(scene: Scene): Detour[] {
  const rects = new Map(scene.shapes.map((s) => [s.id, s.rect]));
  return scene.wires.flatMap((w) => {
    const [from, to] = w.ends ?? [];
    const [a, b] = [rects.get(from ?? ""), rects.get(to ?? "")];
    if (!a || !b || a === b || w.curve || w.points.length < 4) return [];
    const holds = (id: string, end = "") =>
      !!scene.groups[id]?.some((m) => m === end || m === end.split(".")[0]);
    const acrossEnclosures = scene.frames.some((f) => holds(f.id, from) !== holds(f.id, to));
    const [p, q] = [center(a), center(b)];
    const nodes = scene.shapes
      .filter((s) => blocksEdges(s) && !s.parent && !isEnd(s, from) && !isEnd(s, to))
      .filter((s) => segmentHits(p, q, inflate(s.rect, clearance)));
    if (nodes.length) return [{ edge: w.id, around: nodes.map((s) => s.id), acrossEnclosures }];
    if (!leavesSpan(w, a, b)) return [];
    const crossed = scene.wires.filter(
      (o) =>
        o.ends &&
        !o.ends.some((end) => end === from || end === to) &&
        legs(o).some(([r, s]) => strictCross(p, q, r, s)),
    );
    return crossed.length
      ? [{ edge: w.id, around: crossed.map((o) => o.id), acrossEnclosures }]
      : [];
  });
}

/** Whether a wire runs outside the smallest rectangle around both its ends. */
function leavesSpan(w: Wire, a: Rect, b: Rect): boolean {
  const [x0, y0] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
  const [x1, y1] = [Math.max(a.x + a.w, b.x + b.w), Math.max(a.y + a.h, b.y + b.h)];
  return w.points.some((p) => p.x < x0 - 1 || p.x > x1 + 1 || p.y < y0 - 1 || p.y > y1 + 1);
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

/** The pairs of edges that cross and share no end. */
function crossingsOf(wires: Wire[]): Array<[string, string]> {
  return wires.flatMap((a, i) =>
    wires.slice(i + 1).flatMap((b): Array<[string, string]> => {
      if (a.ends?.some((end) => b.ends?.includes(end))) return [];
      const cross = legs(a).some(([p, q]) => legs(b).some(([r, s]) => strictCross(p, q, r, s)));
      return cross ? [[a.id, b.id]] : [];
    }),
  );
}

function strictCross(p: Vec, q: Vec, r: Vec, s: Vec): boolean {
  const t = intersect(p, q, r, s);
  return t !== undefined && t > 0.01 && t < 0.99;
}
