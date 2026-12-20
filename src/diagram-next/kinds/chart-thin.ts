/**
 * Thinning long chart series for drawing: largest-triangle-three-buckets picks the x values that
 * keep each line's shape, and every series keeps the union, so they still share one x axis.
 */
import type { XAxis } from "../axis.ts";
import type { Context } from "../context.ts";
import { chartLimits } from "../style.ts";
import type { Panel, Values } from "./chart-read.ts";

const { thinFrom, thinTo, minPicks, bars: maxBars } = chartLimits;

/**
 * Thin long series for drawing: past `thinFrom` x values, keep the x values LTTB picks for any
 * line, step, area, or band, and the start of each gap, so every series still shares one x.
 * Bars past `maxBars` are an error. Changes `axis` and the series in place; returns false after an
 * error.
 */
export function thin(chart: string, axis: XAxis, panels: Panel[], ctx: Context): boolean {
  const n = axis.values.length;
  const all = panels.flatMap((p) => p.series);
  if (n > maxBars && all.some((s) => s.as === "bar")) {
    ctx.error(
      "chart-bars",
      `${chart} has ${n} bars per series, over ${maxBars}. Aggregate the data first, such as per minute or per run.`,
      [chart],
    );
    return false;
  }
  if (n <= thinFrom || axis.kind === "category") return true;
  const edges = all.flatMap((s) => (s.lo ? [s.hi, s.lo] : [s.hi]));
  // Every series keeps the x values any series picks, so the budget is for their union: series
  // pick fewer each until it fits, the start of each gap aside.
  let keep = new Set<number>();
  for (let target = Math.floor(thinTo / edges.length); ; target = Math.floor(target * 0.7)) {
    keep = new Set([0, n - 1]);
    for (const edge of edges) {
      const points: number[] = [];
      edge.forEach((v, i) => {
        if (typeof v === "number") points.push(i);
        else if (v === null && (i === 0 || edge[i - 1] !== null)) keep.add(i);
      });
      for (const i of lttb(axis.values, edge, points, Math.max(minPicks, target))) keep.add(i);
    }
    if (keep.size <= thinTo || target <= minPicks) break;
  }
  const picked = [...keep].sort((a, b) => a - b);
  const pick = <T>(list: T[]) => picked.map((i) => list[i] as T);
  axis.values = pick(axis.values);
  for (const s of all) {
    s.hi = pick(s.hi);
    s.lo = s.lo && pick(s.lo);
    s.shown = pick(s.shown);
  }
  return true;
}

/**
 * Largest triangle three buckets: `target` of the points at `idx` (increasing, values not null)
 * that keep a line's shape, its peaks and dips included.
 */
function lttb(xs: number[], ys: Values, idx: number[], target: number): number[] {
  if (idx.length <= target) return idx;
  const x = (k: number) => xs[idx[k] as number] as number;
  const y = (k: number) => ys[idx[k] as number] as number;
  const last = idx.length - 1;
  const size = (idx.length - 2) / (target - 2);
  const out = [idx[0] as number];
  let a = 0;
  for (let b = 0; b < target - 2; b++) {
    const [start, end] = [Math.floor(b * size) + 1, Math.floor((b + 1) * size) + 1];
    const next = Math.min(Math.floor((b + 2) * size) + 1, last + 1);
    // The next bucket's mean, or the last point when this is the last bucket.
    let [cx, cy] = [x(last), y(last)];
    if (next > end) {
      [cx, cy] = [0, 0];
      for (let k = end; k < next; k++) [cx, cy] = [cx + x(k), cy + y(k)];
      [cx, cy] = [cx / (next - end), cy / (next - end)];
    }
    let [best, most] = [start, -1];
    for (let k = start; k < end; k++) {
      const area = Math.abs((x(a) - cx) * (y(k) - y(a)) - (x(a) - x(k)) * (cy - y(a)));
      if (area > most) [best, most] = [k, area];
    }
    out.push(idx[best] as number);
    a = best;
  }
  out.push(idx[last] as number);
  return out;
}
