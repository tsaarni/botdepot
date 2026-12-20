/**
 * Where a chart's mark labels go: threshold labels clear of bars and their value labels, range
 * labels in rows of the strip above the plot, and event labels in rows at the plot's top.
 */
import { type XAxis, xLabel } from "../axis.ts";
import type { Context } from "../context.ts";
import { inflate, overlaps } from "../geom.ts";
import { fonts, layout, readingWidth, textGap } from "../style.ts";
import type { Rect } from "../types.ts";
import type { Mark } from "./chart-read.ts";

const L = layout.chart;

/** A box a threshold label must not cover; `drop` removes it, for a value label that may go. */
export interface Taken extends Rect {
  /** A value label: shown until `drop` removes it, which sets `dropped`. */
  drop?: () => void;
  dropped?: boolean;
}

/**
 * Where a threshold label of width `w` goes for a line at `ty`: at the plot's left end above the
 * line, below it, or at the right end above or below, the first that covers nothing in `taken`
 * and stays in the plot. With none free it takes the first that stays in the plot and drops the
 * value labels it covers, since the hover shows those too. The label's box joins `taken`, so the
 * next threshold avoids it. Returns the label's left x and middle y.
 */
export function thresholdSpot(
  w: number,
  ty: number,
  plot: { x0: number; x1: number; y0: number; y1: number },
  taken: Taken[],
): { x: number; y: number } {
  const h = fonts.legend.size / 2;
  const off = textGap + h;
  const spots = [
    { x: plot.x0 + textGap, y: ty - off },
    { x: plot.x0 + textGap, y: ty + off },
    { x: plot.x1 - textGap - w, y: ty - off },
    { x: plot.x1 - textGap - w, y: ty + off },
  ].filter((s) => s.y - h >= plot.y0 && s.y + h <= plot.y1);
  // The label's text box grown by `textGap`, so what it avoids stays that far away.
  const boxOf = (s: { x: number; y: number }) =>
    inflate({ x: s.x, y: s.y - h, w, h: 2 * h }, textGap);
  // A line near the plot's top or bottom edge leaves no spot inside: keep it on the inner side.
  const spot = spots.find((s) => !taken.some((q) => overlaps(q, boxOf(s)))) ??
    spots[0] ?? { x: plot.x0 + textGap, y: ty - plot.y0 < off * 2 ? ty + off : ty - off };
  const box = boxOf(spot);
  for (const q of taken.filter((q) => overlaps(q, box))) if (!q.dropped) q.drop?.();
  taken.push(box);
  return spot;
}

/**
 * Places each range's bar and label in the strip above the plot: the label centered over the
 * range, kept over the plot, and may reach past a short range. A range goes in the first row where
 * its bar overlaps no other bar and its label no other label, so a range nested in another goes
 * one row down; earlier and longer ranges go first. Past `L.stripRows` rows the range goes in the
 * last row with a warning that gives the room it needs. Returns each range's label x, relative to
 * the chart's left edge, and row from 0.
 */
export function stripRows(
  ranges: Mark[],
  g: { left: number; plotW: number; lo: number; unitW: number; width: number },
  axis: XAxis,
  xUnit: string,
  ctx: Context,
): Map<Mark, { x: number; w: number; row: number }> {
  const gap = 2 * textGap;
  const xAt = (v: number) => g.left + (v - g.lo) * g.unitW;
  const placed: Array<{ m: Mark; a: number; b: number; x: number; w: number; row: number }> = [];
  const out = new Map<Mark, { x: number; w: number; row: number }>();
  // A category range covers whole slots: name its first and last category.
  const cat = axis.kind === "category";
  const at = (v: number, end: boolean, unit = end) =>
    xLabel(axis, cat ? (end ? Math.floor(v) : Math.ceil(v)) : v, unit ? xUnit : "");
  const sorted = [...ranges].sort((p, q) => p.from - q.from || q.to - p.to);
  for (const m of sorted) {
    const w = ctx.ts.width(m.look.label, fonts.small);
    const [a, b] = [xAt(m.from), xAt(m.to)];
    const x = Math.min(Math.max((a + b) / 2, g.left + w / 2), g.left + g.plotW - w / 2);
    // Bars that only touch end to end share a row.
    const barHit = (q: (typeof placed)[number]) => q.a < b - 0.5 && a < q.b - 0.5;
    const labelHit = (q: (typeof placed)[number]) =>
      w > 0 && q.w > 0 && Math.abs(q.x - x) < (q.w + w) / 2 + gap;
    let row = 0;
    while (row < L.stripRows && placed.some((q) => q.row === row && (barHit(q) || labelHit(q))))
      row++;
    if (row === L.stripRows) {
      // Among rows whose bars leave room, the one where the label overlaps least.
      const rows = [...Array(L.stripRows).keys()].filter(
        (r) => !placed.some((q) => q.row === r && barHit(q)),
      );
      if (!rows.length) {
        const over = placed.filter(barHit).map((q) => q.m.id);
        ctx.warn(
          "label-fit",
          `Ranges ${over.join(", ")} and ${m.id} overlap at ${at(m.from, false, true)}, more than the ${L.stripRows} rows the strip shows. Merge or drop one of them.`,
          [...over, m.id],
        );
        row = L.stripRows - 1;
      } else {
        const worst = (r: number) =>
          placed
            .filter((q) => q.row === r && labelHit(q))
            .map((q) => ({ q, over: (q.w + w) / 2 + gap - Math.abs(q.x - x) }))
            .sort((s, t) => t.over - s.over)[0] as { q: (typeof placed)[number]; over: number };
        row = rows.reduce((r, s) => (worst(s).over < worst(r).over ? s : r));
        const { q, over } = worst(row);
        const free = Math.max(0, Math.round(w - over));
        const chars = Math.max(1, Math.floor((m.look.label.length * free) / w));
        // Room between label centers grows with the plot; label widths stay.
        const d = Math.abs(q.x - x);
        const wide = d > 1 ? Math.ceil(g.width + g.plotW * (((q.w + w) / 2 + gap) / d - 1)) : 0;
        const widen = wide && wide <= readingWidth ? `, or set "width": ${wide}` : "";
        ctx.warn(
          "label-fit",
          `${m.id}: the label needs ${Math.round(w)} units, but only ${free} are free in the strip at ${at(m.from, false)} to ${at(m.to, true)}, beside ${q.m.id}. Shorten it to about ${chars} characters${widen}.`,
          [m.id, q.m.id],
        );
      }
    }
    placed.push({ m, a, b, x, w, row });
    out.set(m, { x, w, row });
  }
  return out;
}

/**
 * Where each event's label goes at the plot's top: right of its line, or left of it when that
 * side crosses another event's line or leaves the plot, in the first row where no label overlaps.
 * Returns each event's label left x and row from 0, in x order.
 */
export function eventSpots(
  events: Mark[],
  xAt: (v: number) => number,
  x0: number,
  x1: number,
  ctx: Context,
): Map<Mark, { x: number; row: number }> {
  const rows: Array<{ a: number; b: number; row: number }> = [];
  const out = new Map<Mark, { x: number; row: number }>();
  const gap = 2 * textGap;
  for (const m of [...events].sort((a, b) => a.from - b.from)) {
    const ex = xAt(m.from);
    const w = ctx.ts.width(m.look.label, fonts.edge);
    // Event lines run the full height, so a row change cannot clear one: only the side can.
    const others = events.filter((e) => e !== m).map((e) => xAt(e.from));
    const crosses = (lx: number) => others.some((x) => x > lx - textGap && x < lx + w + textGap);
    const sides = [ex + textGap, ex - textGap - w];
    const inPlot = sides.filter((lx) => lx >= x0 && lx + w <= x1);
    const clear = inPlot.filter((lx) => !crosses(lx));
    const picks = clear.length ? clear : inPlot.length ? inPlot : sides.slice(0, 1);
    const free = (lx: number, row: number) =>
      !rows.some((q) => q.row === row && q.a < lx + w + gap && lx < q.b + gap);
    let row = 0;
    while (!picks.some((lx) => free(lx, row))) row++;
    const lx = picks.find((lx) => free(lx, row)) as number;
    rows.push({ a: lx, b: lx + w, row });
    out.set(m, { x: lx, row });
  }
  return out;
}
