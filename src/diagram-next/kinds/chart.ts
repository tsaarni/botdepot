/**
 * Charts: panels of series over one shared x axis of numbers, times, or categories. A series is a
 * top edge and an optional bottom edge, drawn as a line, step, area, band, or bars; a panel may
 * stack its areas and bars. The chart's marks shade x ranges and draw events across every panel,
 * and a panel's thresholds draw value lines. A panel with several series names them in a legend
 * beside its title, and `scene.charts` gives the web view what its hover crosshair needs.
 */
import {
  formatTick,
  formatValue,
  niceScale,
  positionOn,
  readX,
  written,
  type XAxis,
  xLabel,
  xTicks,
} from "../axis.ts";
import type { Context, Json, Kind } from "../context.ts";
import {
  chartLimits,
  chartPalette,
  fonts,
  layout,
  readingWidth,
  textBleed,
  textGap,
} from "../style.ts";
import { slug } from "../text.ts";
import type { Box, ChartHover, Deco, Scene, Style, TextLine } from "../types.ts";
import { type ChartColumns, chartColumns } from "./chart-data.ts";

const L = layout.chart;
// Each label keeps `textGap` from what it sits beside; these spacings follow from it.
/** The middle of a label in `font` that hangs above or below the edge at `y`. */
const above = (y: number, font: { size: number }) => y - textGap - font.size / 2;
const below = (y: number, font: { size: number }) => y + textGap + font.size / 2;
/** A panel's title row, from its top to the plot, clear of the top tick label. */
const titleH = fonts.tick.size / 2 + textGap + fonts.label.size + textBleed;
/** The step between legend rows, and between event label rows. */
const legendRowH = fonts.label.size + textGap;
const eventRowH = fonts.edge.size + textGap;
/** A strip row: a range's label over its bar, and the gap to what comes below. */
const stripRowH = fonts.small.size + textGap + L.stripBar + textGap;
const drawAs = ["line", "step", "area", "bar"] as const;
type As = (typeof drawAs)[number] | "band";
const chartKeys = ["x", "xUnit", "marks", "width"];
const panelKeys = [
  "series",
  "title",
  "unit",
  "thresholds",
  "height",
  "zero",
  "stack",
  "as",
  "data",
];
const seriesKeys = ["y", "from", "to", "as", "dashed", "data"];
const { thinFrom, thinTo, minPicks, bars: maxBars } = chartLimits;
/**
 * One value per x value: null is a gap, where the line breaks; undefined is no sample, as in a
 * table without a row at that x, which the line passes over.
 */
type Values = Array<number | null | undefined>;

/** How a series or mark looks: its name, its style from `set`, and a palette tone without one. */
interface Look {
  label: string;
  style: Style;
  tone?: number;
  dashed?: boolean;
}

interface Series {
  id: string;
  name: string;
  as: As;
  look: Look;
  /** The top edge at each x, and the bottom edge of a band or stacked series; null: from zero. */
  hi: Values;
  lo: Values | null;
  /** Each value as the hover shows it, with its unit; empty for a gap. */
  shown: string[];
}

/** A threshold at value `from`, a range from `from` to `to`, or an event at `from`. */
interface Mark {
  id: string;
  kind: "threshold" | "range" | "event";
  from: number;
  to: number;
  look: Look;
}

interface Panel {
  title: string;
  unit: string;
  series: Series[];
  thresholds: Mark[];
  height: number;
  zero?: boolean;
  /** Its areas and bars stack, each kind on its own. */
  stack: boolean;
}

const r = (v: number) => Math.round(v * 100) / 100;
/** Hover positions: a tenth of a unit is finer than a pointer, and keeps the payload small. */
const r1 = (v: number) => Math.round(v * 10) / 10;
const rect = (x: number, y: number, w: number, h: number) =>
  w > 0 && h > 0 ? `M${r(x)} ${r(y)}h${r(w)}v${r(h)}h${r(-w)}Z` : "";
const numbers = (vs: Values) => vs.filter((v): v is number => typeof v === "number");

export const chartKind: Kind = {
  options: [...chartKeys, "data"],
  build(id, spec, ctx) {
    const empty: Box = { w: 0, h: 0, ids: [id], place() {} };
    const list: unknown[] = Array.isArray(spec.chart) ? spec.chart : [spec.chart];
    const misplaced = list.flatMap((p) =>
      p && typeof p === "object" ? chartKeys.filter((k) => k in p) : [],
    );
    if (misplaced.length) {
      const keys = [...new Set(misplaced)].map((k) => `"${k}"`).join(", ");
      ctx.error("chart-x", `${id}: put ${keys} beside "chart", not inside it.`, [id]);
      return empty;
    }
    if (spec.data !== undefined && typeof spec.x !== "string") {
      ctx.error("chart-data", `${id}: with "data", "x" names the x column of its table.`, [id]);
      return empty;
    }
    const columns =
      typeof spec.x === "string" ? chartColumns(id, spec.x, tableRefs(spec, list), ctx) : undefined;
    if (typeof spec.x === "string" && !columns) return empty;
    const axis = columns?.axis ?? readX(spec.x);
    if (typeof axis === "string") {
      ctx.error("chart-x", `${id}: ${axis}`, [id]);
      return empty;
    }
    if (axis.kind === "number" && spec.xUnit === undefined) {
      const epoch = (lo: number, hi: number) => axis.values.every((v) => v >= lo && v < hi);
      const unit = epoch(1e12, 1e13) ? "milliseconds" : epoch(1e9, 1e10) ? "seconds" : "";
      if (unit)
        ctx.warn(
          "chart-x",
          `${id}: x looks like Unix time in ${unit}, which draws as plain numbers. Write the times as ISO text, such as "2026-01-31T14:05:00Z". If they are no times, name their unit with "xUnit".`,
          [id],
        );
    }
    const known = new Map<string, Known>();
    const several = list.length > 1;
    const source: Source = { axis, columns, data: spec.data, known, several };
    const panels = list.flatMap((raw, i) =>
      readPanel(id, several ? `${id} panel ${i + 1}` : id, raw, source, ctx),
    );
    if (!panels.length) return empty;
    if (!thin(id, axis, panels, ctx)) return empty;
    const marks = readMarks(id, spec.marks, axis, ctx);
    paint(id, panels, marks, ctx);
    return chartBox(id, spec, axis, panels, marks, ctx);
  },
};

/** A series already read: one in several panels keeps its id and look, by name. */
type Known = { id: string; look: Look };

/** What every panel reads its series with. */
interface Source {
  axis: XAxis;
  /** The data tables' columns, when `x` names a column. */
  columns?: ChartColumns;
  /** The chart's `data`, which panels and series without their own take. */
  data: unknown;
  known: Map<string, Known>;
  /** Whether panels stack. */
  several: boolean;
}

/** The data references the series of `chart` read: each one's own `data`, its panel's, or the chart's. */
function tableRefs(spec: Json, list: unknown[]): string[] {
  const refs = new Set<string>();
  const dataOf = (o: unknown, inherited: unknown) =>
    o && typeof o === "object" && "data" in o ? (o as Json).data : inherited;
  for (const panel of list) {
    const pd = dataOf(panel, spec.data);
    const series = panel && typeof panel === "object" ? (panel as Json).series : undefined;
    for (const s of Object.values(series && typeof series === "object" ? series : {})) {
      const ref = dataOf(s, pd);
      if (typeof ref === "string") refs.add(ref);
    }
  }
  return [...refs];
}

/**
 * Thin long series for drawing: past `thinFrom` x values, keep the x values LTTB picks for any
 * line, step, area, or band, and the start of each gap, so every series still shares one x.
 * Bars past `maxBars` are an error. Returns false after an error.
 */
function thin(chart: string, axis: XAxis, panels: Panel[], ctx: Context): boolean {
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

/** One panel of `chart`, or nothing when it has no series. */
function readPanel(
  chart: string,
  where: string,
  raw: unknown,
  { axis, columns, data, known, several }: Source,
  ctx: Context,
): Panel[] {
  const ps = ctx.object(raw, where);
  if (!ps) return [];
  ctx.checkKeys(ps, panelKeys, where);
  const entries = Object.entries(ctx.object(ps.series, `${where}.series`) ?? {});
  if (!entries.length) {
    ctx.error("chart-series", `${where} has no series: "series": {"name": [values], ...}.`, [
      chart,
    ]);
    return [];
  }
  const unit = typeof ps.unit === "string" ? ps.unit : "";
  if (ps.data !== undefined && typeof ps.data !== "string")
    ctx.error("chart-data", `${where}: "data" names a table, such as "artifact:run".`, [chart]);
  for (const key of ["zero", "stack"])
    if (ps[key] !== undefined && typeof ps[key] !== "boolean")
      ctx.error("type", `${where}: "${key}" is true or false.`, [chart]);
  const n = axis.values.length;
  const stack = ps.stack === true;
  // Running totals of each stacked kind at each x, above and below zero.
  const totals = {
    area: [Array(n).fill(0), Array(n).fill(0)],
    bar: [Array(n).fill(0), Array(n).fill(0)],
  } as Record<string, number[][]>;
  const series = entries.map(([name, value]): Series => {
    const own: Json =
      Array.isArray(value) || typeof value === "string"
        ? { y: value }
        : (ctx.object(value, name) ?? {});
    let k = known.get(name);
    if (!k) {
      const id = ctx.register(`${chart}.${slug(name) || "series"}`, "series");
      const opts = ctx.options(id, own);
      ctx.checkKeys(opts, seriesKeys, id);
      k = { id, look: { label: name, style: ctx.style(opts, id), dashed: opts.dashed === true } };
      known.set(name, k);
    } else ctx.checkKeys(own, seriesKeys, k.id);
    const { id, look } = k;
    const band = own.from !== undefined || own.to !== undefined;
    const want = ctx.options(id, own).as ?? ps.as;
    // A stack adds up areas and bars, so its series fill unless they say otherwise.
    let as: As = band ? "band" : axis.kind === "category" ? "bar" : stack ? "area" : "line";
    if (!band && typeof want === "string" && (drawAs as readonly string[]).includes(want))
      as = want as As;
    else if (!band && want !== undefined)
      ctx.error(
        "chart-as",
        `${id}: "as" is one of ${drawAs.map((a) => `"${a}"`).join(", ")}.${ctx.near(String(want), drawAs)}`,
        [id],
      );
    const values = (v: unknown, key: string): Values => {
      const gap = () => Array(n).fill(null);
      if (typeof v !== "string") {
        if (!columns || !Array.isArray(v)) return readValues(id, key, v, n, ctx);
        ctx.error(
          "chart-data",
          `${id}: "${key}" lists values, but "x" is a column, so series name columns too.`,
          [id],
        );
        return gap();
      }
      const ref = own.data ?? ps.data ?? data;
      if (!columns || typeof ref !== "string") {
        ctx.error(
          "chart-data",
          columns
            ? `${id}: "${key}" names column "${v}", but no "data" names its table.`
            : `${id}: "${key}" names column "${v}", but "x" is no column. Name the x column with "data" beside "chart", or give the values as an array.`,
          [id],
        );
        return gap();
      }
      return columns.column(ref, v, id);
    };
    const y = values(band ? own.from : own.y, band ? "from" : "y");
    const to = band ? values(own.to, "to") : [];
    let [lo, hi]: [Values | null, Values] = band ? [y, to] : [null, y];
    const kind = totals[as];
    if (stack && kind) {
      const total = (v: number) => kind[v < 0 ? 1 : 0] as number[];
      lo = y.map((v, i) => (typeof v !== "number" ? v : (total(v)[i] as number)));
      hi = y.map((v, i) => {
        if (typeof v !== "number") return v;
        const t = total(v);
        t[i] = (t[i] as number) + v;
        return t[i] as number;
      });
    }
    const u = unit ? ` ${unit}` : "";
    const shown = y.map((v, i) => {
      if (typeof v !== "number" || (band && typeof to[i] !== "number")) return "";
      return `${formatValue(v)}${band ? ` – ${formatValue(to[i] as number)}` : ""}${u}`;
    });
    return { id, name, as, look, hi, lo, shown };
  });
  if (stack && !series.some((s) => s.as === "area" || s.as === "bar"))
    ctx.warn(
      "chart-stack",
      `${where}: "stack" adds up areas and bars, but its series are lines. Drop "stack", or draw them "as": "area".`,
      [chart],
    );
  const thresholds = labeled(ps.thresholds, `${where}.thresholds`, '{"SLO": 250}', ctx).flatMap(
    ([label, v]) => {
      if (typeof v === "number" && Number.isFinite(v))
        return [mark(chart, "threshold", label, v, v, ctx)];
      ctx.error("chart-mark", `${where}: threshold "${label}" is a value, such as {"SLO": 250}.`, [
        chart,
      ]);
      return [];
    },
  );
  return [
    {
      title: typeof ps.title === "string" ? ps.title : "",
      unit,
      series,
      thresholds,
      height: ctx.positive(ps, "height", several ? L.panelHeight : L.height, where),
      ...(typeof ps.zero === "boolean" && { zero: ps.zero }),
      stack,
    },
  ];
}

/** A series' values: one number or null per x value, reporting anything else. */
function readValues(id: string, key: string, v: unknown, n: number, ctx: Context): Values {
  if (!Array.isArray(v)) {
    ctx.error("chart-series", `${id}: "${key}" is an array of ${n} numbers, one per x value.`, [
      id,
    ]);
    return Array(n).fill(null);
  }
  if (v.length !== n)
    ctx.error(
      "chart-length",
      `${id}: "${key}" has ${v.length} values, but x has ${n}. Give one value per x value, null for a gap.`,
      [id],
    );
  const bad = v.findIndex((x) => x !== null && !(typeof x === "number" && Number.isFinite(x)));
  if (bad >= 0)
    ctx.error(
      "chart-value",
      `${id}: value ${bad + 1} of "${key}" is ${JSON.stringify(v[bad])}; values are numbers, or null for a gap.`,
      [id],
    );
  return Array.from({ length: n }, (_, i) => (typeof v[i] === "number" ? (v[i] as number) : null));
}

/** The entries of an object of label to value, reporting anything else. */
function labeled(raw: unknown, where: string, example: string, ctx: Context): [string, unknown][] {
  if (raw === undefined) return [];
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return Object.entries(raw);
  ctx.error("chart-mark", `${where} is an object of label to value, such as ${example}.`);
  return [];
}

/** A mark registered under its label, with its look from `set`; thresholds warn by default. */
function mark(
  chart: string,
  kind: Mark["kind"],
  label: string,
  from: number,
  to: number,
  ctx: Context,
): Mark {
  const id = ctx.register(`${chart}.${slug(label) || kind}`, kind);
  const opts = ctx.options(id);
  ctx.checkKeys(opts, [], id);
  const style = ctx.style(opts, id);
  const role = kind === "threshold" && !style.role && !style.category ? "warning" : style.role;
  return { id, kind, from, to, look: { label, style: { ...style, ...(role && { role }) } } };
}

/** The chart's `marks`: label to an x value for an event, or to two for a range. */
function readMarks(chart: string, raw: unknown, axis: XAxis, ctx: Context): Mark[] {
  const xs = axis.values;
  const [first, last] = [xs[0] as number, xs[xs.length - 1] as number];
  const [a, b] = [written(axis, first), written(axis, last)];
  const example = `{"deploy": ${a}, "load test": [${a}, ${b}]}`;
  return labeled(raw, `${chart}.marks`, example, ctx).flatMap(([label, v]) => {
    const range = Array.isArray(v);
    const at = (range ? v : [v]).map((x) => positionOn(axis, x));
    const [from, to] = [at[0], at[at.length - 1]];
    if (at.length !== (range ? 2 : 1) || from === undefined || to === undefined) {
      ctx.error(
        "chart-mark",
        `${chart}: mark "${label}" is ${JSON.stringify(v)}. An event is one x value and a range two, written as "x" writes them: ${example}.`,
        [chart],
      );
      return [];
    }
    // A category range covers the slots of both ends, and an event sits at the edge before its
    // slot, "from here on", so its line passes between bars instead of through one.
    const slot = axis.kind === "category" ? 0.5 : 0;
    if (to - from < (slot ? 0 : 1e-9) && range) {
      ctx.error("chart-mark", `${chart}: range "${label}" ends before it starts.`, [chart]);
      return [];
    }
    if (from < first || to > last)
      ctx.warn(
        "chart-mark",
        `${chart}: mark "${label}" reaches outside x, which runs from ${xLabel(axis, first)} to ${xLabel(axis, last)}.`,
        [chart],
      );
    return range
      ? [mark(chart, "range", label, from - slot, to + slot, ctx)]
      : [mark(chart, "event", label, from - slot, from - slot, ctx)];
  });
}

/**
 * Colors for series without a role or category, panel by panel: palette tones in order, skipping
 * those the panel's other series hold, or muted when the panel accents a series, so the accent
 * stands out; a lone series greys when another panel accents one. Tones that look like a role
 * color in view go last: the chart's accent and its marks' roles, and the panel's thresholds and
 * series. A series in several panels keeps the look its
 * first panel gave it. Past four tones in a panel the rest turn muted, with a warning.
 */
function paint(chart: string, panels: Panel[], marks: Mark[], ctx: Context) {
  const { tones, lookalikes } = chartPalette;
  const rolesOf = (looks: Look[]) => looks.flatMap((l) => (l.style.role ? [l.style.role] : []));
  const allSeries = panels.flatMap((p) => p.series.map((s) => s.look));
  const shared = [
    ...rolesOf(allSeries).filter((r) => r === "accent"),
    ...rolesOf(marks.map((m) => m.look)),
  ];
  const painted = new Set<string>();
  for (const [pi, p] of panels.entries()) {
    // A lone series needs no color of its own to be told apart, so beside an accent it greys too.
    const accent =
      p.series.some((s) => s.look.style.role === "accent") ||
      (p.series.length === 1 && shared.includes("accent"));
    const inView = new Set([
      ...shared,
      ...rolesOf([...p.series, ...p.thresholds].map((e) => e.look)),
    ]);
    const alike = (t: number) => [...inView].some((r) => lookalikes[r]?.includes(t));
    const order = [...tones.filter((t) => !alike(t)), ...tones.filter(alike)];
    const held = new Set(p.series.filter((s) => painted.has(s.id)).map((s) => s.look.tone));
    const grey: string[] = [];
    for (const { id, look } of p.series) {
      if (painted.has(id)) continue;
      painted.add(id);
      if (look.style.role || look.style.category) continue;
      const tone = accent ? undefined : order.find((t) => !held.has(t));
      if (tone !== undefined) {
        look.tone = tone;
        held.add(tone);
      } else {
        look.style = { ...look.style, role: "muted" };
        if (!accent) grey.push(id);
      }
    }
    if (grey.length) {
      const where = panels.length > 1 ? `${chart} panel ${pi + 1}` : chart;
      ctx.warn(
        "chart-colors",
        `${where} has ${p.series.length} series and four colors, so ${grey.join(", ")} turn grey. Accent the series the text is about ("set": {"${p.series[0]?.id}": {"role": "accent"}}) to grey the rest, or split them into panels.`,
        grey,
      );
    }
  }
}

/** A deco's look fields. */
const lookOf = (look: Look) => ({
  label: look.label,
  ...look.style,
  ...(look.tone && { tone: look.tone }),
  ...(look.dashed && { dashed: true }),
});

/**
 * What a panel's legend shows: every series, when it has several; past `legendNamed` with an
 * accent among them, the colored ones by name and a count of the greyed rest.
 */
function legend(p: Panel): { named: Series[]; others: number } {
  if (p.series.length < 2) return { named: [], others: 0 };
  const grey = (s: Series) => s.look.style.role === "muted";
  const accent = p.series.some((s) => s.look.style.role === "accent");
  if (!accent || p.series.length <= L.legendNamed) return { named: p.series, others: 0 };
  return { named: p.series.filter((s) => !grey(s)), others: p.series.filter(grey).length };
}

/** A panel's value scale: areas and bars start from zero, room above for bar value labels. */
function valueScale(p: Panel, labels: boolean) {
  const vals = [
    ...p.series.flatMap((s) => numbers([...s.hi, ...(s.lo ?? [])])),
    ...p.thresholds.map((t) => t.from),
  ];
  if (!vals.length) vals.push(0);
  let [min, max] = [Math.min(...vals), Math.max(...vals)];
  const fills = p.series.some((s) => s.as === "area" || s.as === "bar");
  // A line may float, but one close to zero reads better from zero.
  const zero = fills || (p.zero ?? (min >= 0 ? min <= max / 2 : max <= 0 ? max >= min / 2 : true));
  if (zero) [min, max] = [Math.min(0, min), Math.max(0, max)];
  const room = labels ? (max - min) / 10 : 0;
  if (room) [min, max] = [min < 0 ? min - room : min, max > 0 ? max + room : max];
  const scale = niceScale(min, max, Math.max(2, Math.round(p.height / L.yTickGap)));
  const top = Math.max(Math.abs(scale.lo), Math.abs(scale.hi));
  return { ...scale, labels: scale.ticks.map((t) => formatTick(t, scale.step, top)) };
}

function chartBox(
  id: string,
  spec: Json,
  axis: XAxis,
  panels: Panel[],
  marks: Mark[],
  ctx: Context,
): Box {
  const width = ctx.positive(spec, "width", L.width, id);
  const xUnit = typeof spec.xUnit === "string" ? spec.xUnit : "";
  const xs = axis.values;
  const category = axis.kind === "category";
  // Bars and categories sit in a slot around each x value, as wide as the closest two are apart.
  const gaps = xs.slice(1).map((v, i) => v - (xs[i] as number));
  const step = gaps.length ? Math.min(...gaps) : 1;
  const bars = panels.some((p) => p.series.some((s) => s.as === "bar"));
  const pad = bars || category ? step / 2 : 0;
  let [lo, hi] = [(xs[0] as number) - pad, (xs[xs.length - 1] as number) + pad];
  if (hi <= lo) [lo, hi] = [lo - 0.5, hi + 0.5];

  const laid = panels.map((p) => ({ ...p, y0: 0, y1: 0 }));
  const scales = laid.map((p) =>
    valueScale(p, category && !p.stack && p.series.some((s) => s.as === "bar")),
  );
  const tickW = Math.max(
    ...scales.flatMap((s) => s.labels.map((t) => ctx.ts.width(t, fonts.tick))),
  );
  const left = tickW + L.labelPad;
  const plotW = width - left - L.labelPad;
  const rows = laid.map((p) => titleRow(p, 0, 0, plotW, ctx));
  const titleW = Math.max(...rows.map((t) => t.titleW));
  if (titleW > plotW)
    ctx.warn(
      "chart-width",
      `${id}: a title and its unit need ${Math.round(titleW)} units, but the plot is ${Math.round(plotW)} wide. Shorten the title, or raise "width".`,
      [id],
    );
  const unitW = plotW / (hi - lo);
  const slotW = step * unitW;
  if (category) {
    const wide = axis.names.filter((n) => ctx.ts.width(n, fonts.tick) > slotW - 6);
    if (wide.length)
      ctx.warn(
        "label-fit",
        `${id}: ${wide.map((n) => `"${n}"`).join(", ")} ${wide.length > 1 ? "are" : "is"} wider than ${Math.round(slotW)} units, the room of each category. Shorten them, or raise "width".`,
        [id],
      );
  }
  const ranges = marks.filter((m) => m.kind === "range");
  const events = marks.filter((m) => m.kind === "event");
  const strip = stripRows(ranges, { left, plotW, lo, unitW, width }, axis, xUnit, ctx);
  const stripRowsUsed = Math.max(0, ...[...strip.values()].map((s) => s.row + 1));
  let y = stripRowsUsed * stripRowH;
  for (const [pi, p] of laid.entries()) {
    if (p.title || p.unit || p.series.length > 1)
      y += titleH + ((rows[pi]?.rows ?? 1) - 1) * legendRowH;
    p.y0 = y;
    p.y1 = y + p.height;
    y = p.y1 + L.panelGap;
  }
  const last = laid[laid.length - 1] as (typeof laid)[number];

  return {
    w: width,
    h: last.y1 + L.axisH,
    ids: [id],
    place(scene, ox, oy) {
      const x0 = ox + left;
      const x1 = x0 + plotW;
      const xAt = (v: number) => x0 + (v - lo) * unitW;
      const top = oy + (laid[0]?.y0 ?? 0);
      const bottom = oy + last.y1;
      const decos: Deco[] = [];
      const late: Deco[] = [];
      for (const m of ranges) {
        const [a, b] = [xAt(m.from), xAt(m.to)];
        const look = lookOf(m.look);
        decos.push({
          id: m.id,
          cls: "range",
          d: laid.map((p) => rect(a, oy + p.y0, b - a, p.height)).join(""),
          ...look,
        });
        const text = m.look.label;
        const place = strip.get(m) ?? { x: 0, row: 0 };
        const sy = oy + place.row * stripRowH;
        const barY = sy + fonts.small.size + textGap;
        late.push({
          id: m.id,
          cls: "strip",
          d: rect(a + 1, barY, b - a - 2, L.stripBar),
          lines: [
            { text, x: ox + place.x, y: above(barY, fonts.small), ...fonts.small, muted: true },
          ],
          ...look,
        });
        // Over everything, shown while a step focuses the range: it fades the rest of the plot.
        late.push({
          id: m.id,
          cls: "scrim",
          d: rect(x0, oy, a - x0, bottom - oy) + rect(b, oy, x1 - b, bottom - oy),
        });
      }
      const hover: ChartHover = {
        x0,
        x1,
        top,
        bottom,
        xs: xs.map((v) => r1(xAt(v))),
        xLabels: xs.map((v) => xLabel(axis, v, xUnit)),
        panels: [],
      };
      laid.forEach((p, pi) => {
        const scale = scales[pi] as ReturnType<typeof valueScale>;
        const yAt = (v: number) => oy + p.y1 - ((v - scale.lo) / (scale.hi - scale.lo)) * p.height;
        const zero = yAt(Math.min(Math.max(0, scale.lo), scale.hi));
        const grid = scale.ticks.filter((t) => t !== 0);
        decos.push({ cls: "rule", d: grid.map((t) => `M${r(x0)} ${r(yAt(t))}H${r(x1)}`).join("") });
        if (scale.lo <= 0 && scale.hi >= 0)
          decos.push({ cls: "axis", d: `M${r(x0)} ${r(zero)}H${r(x1)}` });
        scale.ticks.forEach((t, i) => {
          const text = scale.labels[i] as string;
          const w = ctx.ts.width(text, fonts.tick);
          scene.texts.push({
            text,
            x: x0 - L.labelPad - w / 2,
            y: yAt(t),
            ...fonts.tick,
            muted: true,
          });
        });
        const lines = (rows[pi]?.rows ?? 1) - 1;
        titleRow(
          p,
          x0,
          above(oy + p.y0 - fonts.tick.size / 2, fonts.label) - lines * legendRowH,
          plotW,
          ctx,
          scene,
          decos,
        );
        for (const s of p.series)
          if (s.as === "band" || s.as === "area")
            decos.push({
              id: s.id,
              cls: "fill",
              d: fillPath(xs, s, xAt, yAt, zero),
              ...lookOf(s.look),
            });
        const barSeries = p.series.filter((s) => s.as === "bar");
        const stack = p.stack;
        // Bars side by side share their slot, each at most `barMax` wide; a stack is one bar.
        const n = stack ? 1 : Math.max(1, barSeries.length);
        const bw = Math.min((slotW * L.barFill) / n, L.barMax);
        const groupW = bw * n;
        const room = n > 1 ? bw + 6 : slotW - 8;
        // What a threshold label must not cover: bars and their value labels.
        const taken: Taken[] = [];
        barSeries.forEach((s, j) => {
          let d = "";
          const lines: TextLine[] = [];
          s.hi.forEach((v, i) => {
            if (typeof v !== "number") return;
            const bx = xAt(xs[i] as number) - groupW / 2 + (stack ? 0 : j * bw);
            const base = s.lo ? yAt(s.lo[i] as number) : zero;
            let [ya, yb] = [Math.min(base, yAt(v)), Math.max(base, yAt(v))];
            // A gap in the background color between grouped bars and between stacked segments,
            // unless the bar is too small to spare it.
            const g = n > 1 && bw > 2 * L.barGap ? L.barGap : 0;
            if (stack && s.lo?.[i] !== 0 && yb - ya > 2 * L.barGap) {
              if (v >= 0) yb -= L.barGap;
              else ya += L.barGap;
            }
            d += rect(bx + g / 2, ya, Math.max(1, bw - g), yb - ya);
            taken.push({ x0: bx, y0: ya, x1: bx + bw, y1: yb });
            const text = formatValue(v);
            const tw = ctx.ts.width(text, fonts.tick);
            if (category && !stack && tw <= room) {
              const line = {
                text,
                x: bx + bw / 2,
                y: v < 0 ? below(yb, fonts.tick) : above(ya, fonts.tick),
                ...fonts.tick,
                muted: true,
              };
              lines.push(line);
              const h = fonts.tick.size / 2;
              const box: Taken = {
                x0: line.x - tw / 2,
                y0: line.y - h,
                x1: line.x + tw / 2,
                y1: line.y + h,
                drop: () => {
                  lines.splice(lines.indexOf(line), 1);
                  box.dropped = true;
                },
              };
              taken.push(box);
            }
          });
          decos.push({ id: s.id, cls: "bars", d, lines, ...lookOf(s.look) });
        });
        for (const t of p.thresholds) {
          const ty = yAt(t.from);
          const text = `${t.look.label} ${formatValue(t.from)}${p.unit ? ` ${p.unit}` : ""}`;
          const spot = thresholdSpot(
            ctx.ts.width(text, fonts.legend),
            ty,
            { x0, x1, y0: oy + p.y0, y1: oy + p.y1 },
            taken,
          );
          // The line breaks around bar values it would pass within `textGap` of.
          const breaks = taken
            .filter((q) => q.drop && !q.dropped && q.y0 - textGap < ty && ty < q.y1 + textGap)
            .map((q) => [q.x0 - textGap, q.x1 + textGap] as const)
            .sort((a, b) => a[0] - b[0]);
          let d = "";
          let from = x0;
          for (const [a, b] of breaks) {
            if (a > from) d += `M${r(from)} ${r(ty)}H${r(a)}`;
            from = Math.max(from, b);
          }
          if (from < x1) d += `M${r(from)} ${r(ty)}H${r(x1)}`;
          decos.push({
            id: t.id,
            cls: "threshold",
            d,
            lines: [{ text, x: spot.x, y: spot.y, ...fonts.legend, start: true, halo: true }],
            ...lookOf(t.look),
          });
        }
        for (const s of p.series)
          if (s.as !== "band" && s.as !== "bar")
            decos.push({
              id: s.id,
              cls: "series",
              d: linePath(xs, s.hi, xAt, yAt, s.as === "step"),
              ...lookOf(s.look),
            });
        hover.panels.push({
          top: oy + p.y0,
          bottom: oy + p.y1,
          series: p.series.map((s) => ({
            id: s.id,
            name: s.name,
            // No dot on bands, nor on bars, which may sit beside the crosshair.
            ys: s.hi.map((v) =>
              typeof v !== "number" || s.as === "band" || s.as === "bar" ? null : r1(yAt(v)),
            ),
            values: s.shown,
          })),
        });
      });
      decos.push(...eventDecos(events, xAt, x0, x1, top, bottom, ctx));
      // Ticks within the data, not the padding that bars add around it.
      const [ta, tb] = xs.length > 1 ? [xs[0] as number, xs[xs.length - 1] as number] : [lo, hi];
      const ticks = xTicks(axis, ta, tb, Math.max(2, Math.round(plotW / L.xTickGap)), xUnit);
      decos.push({
        cls: "axis",
        d: ticks.map((t) => `M${r(xAt(t.at))} ${r(bottom)}v${L.tickLen}`).join(""),
      });
      for (const t of ticks)
        scene.texts.push({
          text: t.label,
          x: xAt(t.at),
          y: below(bottom + L.tickLen, fonts.tick),
          ...fonts.tick,
          muted: true,
        });
      scene.decos.push(...decos, ...late);
      scene.charts.push(hover);
      // Not the ranges: focusing the chart would show their scrims and fade it.
      scene.groups[id] = [
        ...new Set([
          ...laid.flatMap((p) => [...p.series, ...p.thresholds].map((e) => e.id)),
          ...events.map((m) => m.id),
        ]),
      ];
    },
  };
}

/**
 * A panel's title row: the title in bold, its unit muted, then a legend of its series, each with
 * a swatch as it draws: a stroke for lines, a square for bars and bands. The legend wraps onto more
 * rows, `legendRowH` apart, to stay within `maxW`. Returns the number of rows and the width of the
 * title and unit alone.
 */
function titleRow(
  p: Panel,
  x: number,
  y: number,
  maxW: number,
  ctx: Context,
  scene?: Scene,
  decos?: Deco[],
): { rows: number; titleW: number } {
  const width = (text: string, font: typeof fonts.label) => ctx.ts.width(text, font);
  const start = x;
  if (p.title) {
    scene?.texts.push({ text: p.title, x, y, ...fonts.label, start: true });
    x += width(p.title, fonts.label) + 6;
  }
  if (p.unit) {
    scene?.texts.push({ text: p.unit, x, y, ...fonts.small, start: true, muted: true });
    x += width(p.unit, fonts.small);
  }
  const titleW = x - start;
  if (p.title || p.unit) x += 14;
  let row = 0;
  const { named, others } = legend(p);
  const muted = p.series.find((s) => s.look.style.role === "muted");
  const rest = others && muted ? [{ ...muted, id: "", name: `${others} others` }] : [];
  for (const s of [...named, ...rest]) {
    const w = 19 + width(s.name, fonts.legend);
    if (x > start && x + w > start + maxW) {
      row++;
      x = start;
    }
    const ly = y + row * legendRowH;
    const line = s.as !== "bar" && s.as !== "band";
    decos?.push({
      ...(s.id && { id: s.id }),
      cls: line ? "series" : s.as === "bar" ? "bars" : "fill",
      d: line ? `M${r(x)} ${r(ly)}h14` : rect(x + 2, ly - 5, 10, 10),
      lines: [{ text: s.name, x: x + 19, y: ly, ...fonts.legend, start: true }],
      ...lookOf({ ...s.look, label: s.name }),
    });
    x += w + 16;
  }
  return { rows: row + 1, titleW };
}

/** A box a threshold label must not cover; `drop` removes it, for a value label that may go. */
interface Taken {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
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
function thresholdSpot(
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
  const boxOf = (s: { x: number; y: number }) => ({
    x0: s.x - textGap,
    y0: s.y - h - textGap,
    x1: s.x + w + textGap,
    y1: s.y + h + textGap,
  });
  const hits = (b: Taken) => (q: Taken) => q.x0 < b.x1 && b.x0 < q.x1 && q.y0 < b.y1 && b.y0 < q.y1;
  // A line near the plot's top or bottom edge leaves no spot inside: keep it on the inner side.
  const spot = spots.find((s) => !taken.some(hits(boxOf(s)))) ??
    spots[0] ?? { x: plot.x0 + textGap, y: ty - plot.y0 < off * 2 ? ty + off : ty - off };
  const box = boxOf(spot);
  for (const q of taken.filter(hits(box))) if (!q.dropped) q.drop?.();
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
function stripRows(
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
 * Event lines across the plot, their labels at its top: right of the line, or left of it when that
 * side crosses another event's line or leaves the plot, in the first row where no label overlaps.
 */
function eventDecos(
  events: Mark[],
  xAt: (v: number) => number,
  x0: number,
  x1: number,
  top: number,
  bottom: number,
  ctx: Context,
): Deco[] {
  const rows: Array<{ a: number; b: number; row: number }> = [];
  const gap = 2 * textGap;
  return [...events]
    .sort((a, b) => a.from - b.from)
    .map((m) => {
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
      const y = below(top, fonts.edge) + row * eventRowH;
      return {
        id: m.id,
        cls: "event",
        d: `M${r(ex)} ${r(top)}V${r(bottom)}`,
        lines: [{ text: m.look.label, x: lx, y, ...fonts.edge, start: true, halo: true }],
        ...lookOf(m.look),
      };
    });
}

/** A line through the values, broken at gaps; a step holds each value until the next x. */
function linePath(
  xs: number[],
  ys: Values,
  xAt: (v: number) => number,
  yAt: (v: number) => number,
  step: boolean,
): string {
  let d = "";
  let pen = false;
  xs.forEach((xv, i) => {
    const v = ys[i];
    if (v === undefined) return;
    if (v === null) {
      pen = false;
      return;
    }
    const [px, py] = [r(xAt(xv)), r(yAt(v))];
    d += !pen ? `M${px} ${py}` : step ? `H${px}V${py}` : `L${px} ${py}`;
    pen = true;
  });
  return d;
}

/**
 * The fill between a series' edges, its bottom at `zero` without one: a shape per run between
 * gaps, passing over x values without a sample.
 */
function fillPath(
  xs: number[],
  s: Series,
  xAt: (v: number) => number,
  yAt: (v: number) => number,
  zero: number,
): string {
  const at = (vs: Values | null, i: number) =>
    `${r(xAt(xs[i] as number))} ${r(vs ? yAt(vs[i] as number) : zero)}`;
  let d = "";
  let run: number[] = [];
  const close = () => {
    if (run.length)
      d += `M${[...run.map((k) => at(s.hi, k)), ...run.reverse().map((k) => at(s.lo, k))].join("L")}Z`;
    run = [];
  };
  for (let i = 0; i < xs.length; i++) {
    if (s.hi[i] === null || s.lo?.[i] === null) close();
    else if (typeof s.hi[i] === "number" && (!s.lo || typeof s.lo[i] === "number")) run.push(i);
  }
  close();
  return d;
}
