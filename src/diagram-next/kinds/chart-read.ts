/**
 * Reading a chart's panels and marks: each series' values, how it draws, and its stacking; the
 * panel's thresholds; and the chart's ranges and events. Also the types the other chart modules
 * share.
 */
import { formatValue, positionOn, written, type XAxis, xLabel } from "../axis.ts";
import type { Context, Json } from "../context.ts";
import { layout } from "../style.ts";
import { slug } from "../text.ts";
import type { Style } from "../types.ts";
import type { ChartColumns } from "./chart-data.ts";

const L = layout.chart;
const drawAs = ["line", "step", "area", "bar"] as const;
export type As = (typeof drawAs)[number] | "band";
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

/**
 * One value per x value: null is a gap, where the line breaks; undefined is no sample, as in a
 * table without a row at that x, which the line passes over.
 */
export type Values = Array<number | null | undefined>;

/** How a series or mark looks: its name, its style from `set`, and a palette tone without one. */
export interface Look {
  label: string;
  style: Style;
  tone?: number;
  dashed?: boolean;
}

export interface Series {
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
export interface Mark {
  id: string;
  kind: "threshold" | "range" | "event";
  from: number;
  to: number;
  look: Look;
}

export interface Panel {
  title: string;
  unit: string;
  series: Series[];
  thresholds: Mark[];
  height: number;
  zero?: boolean;
  /** Its areas and bars stack, each kind on its own. */
  stack: boolean;
}

/** A series already read: one in several panels keeps its id and look, by name. */
type Known = { id: string; look: Look };

/** What every panel reads its series with. */
export interface Source {
  axis: XAxis;
  /** The data tables' columns, when `x` names a column. */
  columns?: ChartColumns;
  /** The chart's `data`, which panels and series without their own take. */
  data: unknown;
  known: Map<string, Known>;
  /** Whether panels stack. */
  several: boolean;
}

/** One panel of `chart`, or nothing when it has no series. */
export function readPanel(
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
    let drawn: As = band ? "band" : axis.kind === "category" ? "bar" : stack ? "area" : "line";
    if (!band && typeof want === "string" && (drawAs as readonly string[]).includes(want))
      drawn = want as As;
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
    const u = unit ? ` ${unit}` : "";
    const shown = y.map((v, i) => {
      if (typeof v !== "number" || (band && typeof to[i] !== "number")) return "";
      return `${formatValue(v)}${band ? ` – ${formatValue(to[i] as number)}` : ""}${u}`;
    });
    return { id, name, as: drawn, look, hi: band ? to : y, lo: band ? y : null, shown };
  });
  if (stack) stackUp(series);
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

/**
 * Stacks a panel's areas and bars, each kind on its own: each series sits on the running total of
 * those before it, values above zero on the total above and values below on the total below.
 */
function stackUp(series: Series[]) {
  const totals = new Map<As, [number[], number[]]>();
  for (const s of series) {
    if (s.as !== "area" && s.as !== "bar") continue;
    const y = s.hi;
    let kind = totals.get(s.as);
    if (!kind) {
      kind = [y.map(() => 0), y.map(() => 0)];
      totals.set(s.as, kind);
    }
    const total = (v: number) => kind[v < 0 ? 1 : 0];
    s.lo = y.map((v, i) => (typeof v !== "number" ? v : (total(v)[i] as number)));
    s.hi = y.map((v, i) => {
      if (typeof v !== "number") return v;
      const t = total(v);
      t[i] = (t[i] as number) + v;
      return t[i] as number;
    });
  }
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
export function readMarks(chart: string, raw: unknown, axis: XAxis, ctx: Context): Mark[] {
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
