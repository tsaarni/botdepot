/**
 * Chart axes: x values as a source writes them (numbers, clock times, dates, or categories), nice
 * ticks for numbers and times, and the labels of ticks and of hovered values.
 */

/** How the x values are written. Times are held as seconds. */
export type AxisKind = "number" | "clock" | "date" | "category";

export interface XAxis {
  kind: AxisKind;
  /** Each value's position: the number, seconds for times, the index for categories. */
  values: number[];
  /** Category names, by index; empty for other kinds. */
  names: string[];
  /** Dates show in the zone of the first value: its offset from UTC, in seconds. */
  offset: number;
}

/** A tick: its position and label. */
export interface Tick {
  at: number;
  label: string;
}

const clockRe = /^(\d{1,2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?$/;
const dateRe = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?(Z|[+-]\d{2}:?\d{2})?$/;
const durationRe = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)$/;
const durations: Record<string, number> = { ms: 0.001, s: 1, m: 60, h: 3600, d: 86400 };
const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
/** The most values an `x` range may expand to. */
const maxValues = 10000;

/** How one written value reads; undefined for anything that is no x value. */
export function kindOf(v: unknown): AxisKind | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? "number" : undefined;
  if (typeof v !== "string" || !v.trim()) return undefined;
  if (clockRe.test(v)) return "clock";
  if (dateRe.test(v)) return "date";
  return "category";
}

/** The position of a written value of `kind`; undefined when it is not one. */
export function position(v: unknown, kind: AxisKind): number | undefined {
  if (kindOf(v) !== kind || kind === "category") return undefined;
  if (kind === "number") return v as number;
  if (kind === "clock") {
    const [, h, m, s] = clockRe.exec(v as string) as RegExpExecArray;
    return Number(h) * 3600 + Number(m) * 60 + Number(s ?? 0);
  }
  const text = (v as string).replace(" ", "T");
  const ms = Date.parse(
    /Z$|[+-]\d{2}:?\d{2}$/.test(text) || !text.includes("T") ? text : `${text}Z`,
  );
  if (Number.isNaN(ms)) return undefined;
  // Date.parse rolls over impossible dates such as Feb 30; reject them instead.
  const d = new Date(ms + zoneOffset(v as string) * 1000);
  const [y, mo, day, h = 0, mi = 0] = ((v as string).match(/\d+/g) ?? []).map(Number);
  const same =
    d.getUTCFullYear() === y &&
    d.getUTCMonth() + 1 === mo &&
    d.getUTCDate() === day &&
    d.getUTCHours() === h &&
    d.getUTCMinutes() === mi;
  return same ? ms / 1000 : undefined;
}

/** The position of a value written as `x` writes them on `axis`; undefined for anything else. */
export function positionOn(axis: XAxis, v: unknown): number | undefined {
  if (axis.kind !== "category") return position(v, axis.kind);
  const i = typeof v === "string" ? axis.names.indexOf(v) : -1;
  return i < 0 ? undefined : i;
}

/** A position on `axis` written as `x` writes it, for examples in messages. */
export function written(axis: XAxis, v: number): string {
  if (axis.kind === "category") return JSON.stringify(axis.names[v] ?? "");
  if (axis.kind === "number") return String(v);
  if (axis.kind === "clock") return `"${xLabel(axis, v)}"`;
  return `"${new Date(v * 1000).toISOString().slice(0, 16)}Z"`;
}

/** A date's offset from UTC in seconds; 0 for UTC or no zone. */
function zoneOffset(v: string): number {
  const m = /([+-])(\d{2}):?(\d{2})$/.exec(v);
  if (!m || !v.includes(":")) return 0;
  return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 3600 + Number(m[3]) * 60);
}

/**
 * Read `x`: an array of values written one way, or a range `{"from", "to", "every"}` of numbers
 * or times. Returns a message that says how to write it when it is malformed.
 */
export function readX(x: unknown): XAxis | string {
  if (Array.isArray(x)) {
    if (!x.length) return '"x" is empty. Give one x value per data point.';
    const kinds = new Set(x.map(kindOf));
    if (kinds.has(undefined))
      return `x value ${x.findIndex((v) => kindOf(v) === undefined) + 1} is ${JSON.stringify(x.find((v) => kindOf(v) === undefined))}; x values are numbers, times ("14:05", "2026-01-31T14:05Z"), or category names.`;
    if (kinds.size > 1)
      return `"x" mixes ${[...kinds].join(" and ")} values. Write every x value the same way.`;
    const kind = [...kinds][0] as AxisKind;
    if (kind === "category") {
      const names = x.map(String);
      const dup = names.find((n, i) => names.indexOf(n) !== i);
      if (dup) return `"x" names "${dup}" twice; categories are unique.`;
      return { kind, values: names.map((_, i) => i), names, offset: 0 };
    }
    const read = x.map((v) => position(v, kind));
    const bad = read.indexOf(undefined);
    if (bad >= 0) return `x value ${bad + 1}, "${x[bad]}", is no date.`;
    const values = read as number[];
    const back = values.findIndex((v, i) => i > 0 && v <= (values[i - 1] as number));
    if (back > 0)
      return values[back] === values[back - 1]
        ? `x value ${back + 1}, ${JSON.stringify(x[back])}, repeats value ${back}; each x value comes once, so aggregate rows that share one.`
        : `x value ${back + 1}, ${JSON.stringify(x[back])}, comes before value ${back}, ${JSON.stringify(x[back - 1])}; x values increase, so sort the rows by x.`;
    return {
      kind,
      values,
      names: [],
      offset: kind === "date" ? zoneOffset(x[0] as string) : 0,
    };
  }
  if (x && typeof x === "object") {
    const { from, to, every, ...rest } = x as Record<string, unknown>;
    const hint =
      'A range is {"from": 0, "to": 300, "every": 10}; times take "every": "30s", "5m", "1h", or "1d".';
    if (Object.keys(rest).length) return `"x" has unknown key "${Object.keys(rest)[0]}". ${hint}`;
    const kind = kindOf(from);
    if (!kind || kind === "category" || kindOf(to) !== kind)
      return `"x" range needs "from" and "to" written the same way, as numbers or times. ${hint}`;
    const a = position(from, kind);
    const b = position(to, kind);
    if (a === undefined || b === undefined)
      return `"x" range ${a === undefined ? "from" : "to"} is no date. ${hint}`;
    const dm = typeof every === "string" ? durationRe.exec(every) : undefined;
    const step =
      typeof every === "number"
        ? every
        : dm
          ? Number(dm[1]) * (durations[dm[2] as string] ?? 1)
          : NaN;
    if (!(step > 0)) return `"x" range needs "every" above 0. ${hint}`;
    if (kind === "number" && typeof every === "string")
      return `"x" counts numbers, so "every" is a number. ${hint}`;
    if (b <= a) return `"x" range ends before it starts.`;
    const count = Math.floor((b - a) / step + 1e-9) + 1;
    if (count > maxValues)
      return `"x" range makes ${count} values, over ${maxValues}. Sample less often.`;
    const values = Array.from({ length: count }, (_, i) => clean(a + i * step));
    return { kind, values, names: [], offset: kind === "date" ? zoneOffset(from as string) : 0 };
  }
  return '"x" is the shared x values: an array such as [0, 10, 20], or a range {"from": 0, "to": 300, "every": 10}.';
}

/** Drops float noise such as 0.30000000000000004. */
const clean = (v: number) => Number(v.toPrecision(12));

/** The 1, 2, or 5 times a power of ten closest above a span split into `count`. */
function increment(lo: number, hi: number, count: number): number {
  const raw = (hi - lo) / Math.max(1, count);
  const p = 10 ** Math.floor(Math.log10(raw));
  const e = raw / p;
  return (e >= Math.sqrt(50) ? 10 : e >= Math.sqrt(10) ? 5 : e >= Math.sqrt(2) ? 2 : 1) * p;
}

/**
 * A value scale for about `count` intervals: the domain widened to nice round ends, and its ticks.
 * An empty span gets room around its one value.
 */
export function niceScale(lo: number, hi: number, count: number) {
  if (hi - lo < 1e-12) {
    const pad = Math.abs(lo) / 10 || 1;
    [lo, hi] = [lo - pad, hi + pad];
  }
  let step = increment(lo, hi, count);
  // A second pass, since widening the ends can change the step.
  step = increment(Math.floor(lo / step) * step, Math.ceil(hi / step) * step, count);
  const [a, b] = [Math.floor(lo / step + 1e-9), Math.ceil(hi / step - 1e-9)];
  const ticks: number[] = [];
  for (let i = a; i <= b; i++) ticks.push(clean(i * step));
  return { lo: clean(a * step), hi: clean(b * step), step, ticks };
}

/**
 * A number as a tick label: as many decimals as `step` needs, and k, M, or G when `top`, the
 * largest tick, has five digits or more.
 */
export function formatTick(v: number, step: number, top: number): string {
  const div =
    Math.abs(top) >= 1e10 ? 1e9 : Math.abs(top) >= 1e7 ? 1e6 : Math.abs(top) >= 1e4 ? 1e3 : 1;
  const suffix = { 1: "", 1000: "k", 1000000: "M", 1000000000: "G" }[div] ?? "";
  const decimals = Math.max(0, -Math.floor(Math.log10(step / div) + 1e-9));
  return `${clean(v / div).toFixed(decimals)}${suffix}`;
}

/** A data value as a label: three significant digits, with k or M from 10 000 up. */
export function formatValue(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return `${Number((v / 1e6).toPrecision(3))}M`;
  if (a >= 1e4) return `${Number((v / 1e3).toPrecision(3))}k`;
  if (a >= 100) return String(Math.round(v));
  return String(Number(v.toPrecision(3)));
}

/** Time steps in seconds, for times that span less than a few weeks. */
const ladder = [
  1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400, 172800,
  604800,
];

/**
 * Ticks for the x span `lo` to `hi`, about `count` of them, inside the span. Categories take one
 * each; numbers take nice steps; times take a step from a ladder of seconds, minutes, hours, days, months, and years.
 * `unit` is added to the last number tick.
 */
export function xTicks(axis: XAxis, lo: number, hi: number, count: number, unit = ""): Tick[] {
  if (axis.kind === "category") return axis.names.map((label, at) => ({ at, label }));
  if (axis.kind === "number") {
    const step = increment(lo, hi, count);
    const top = Math.max(Math.abs(lo), Math.abs(hi));
    const ticks: Tick[] = [];
    for (let i = Math.ceil(lo / step - 1e-9); i * step <= hi + step * 1e-9; i++)
      ticks.push({ at: clean(i * step), label: formatTick(i * step, step, top) });
    const last = ticks[ticks.length - 1];
    if (last && unit) last.label += ` ${unit}`;
    return ticks;
  }
  const raw = (hi - lo) / Math.max(1, count);
  const step = ladder.find((s) => s >= raw);
  if (step !== undefined && (axis.kind === "date" || step < 86400)) {
    const align = Math.min(step, 86400);
    const ticks: Tick[] = [];
    for (let t = Math.ceil((lo + axis.offset) / align) * align - axis.offset; t <= hi; t += step)
      ticks.push({ at: t, label: timeLabel(axis, t, step) });
    return ticks;
  }
  if (axis.kind === "clock") return [lo, hi].map((t) => ({ at: t, label: timeLabel(axis, t, 60) }));
  // Months, then years, counted on the calendar.
  const monthSpan = 2629746;
  const every =
    [1, 3, 6, 12].find((m) => m * monthSpan >= raw) ?? 12 * Math.ceil(raw / (12 * monthSpan));
  const d = new Date((lo + axis.offset) * 1000);
  let y = d.getUTCFullYear();
  const onFirst = d.getUTCDate() === 1 && d.getTime() % 86400000 === 0;
  let m = d.getUTCMonth() + (onFirst ? 0 : 1);
  const ticks: Tick[] = [];
  for (;;) {
    if (m > 11) [y, m] = [y + Math.floor(m / 12), m % 12];
    if ((y * 12 + m) % every === 0) {
      const t = Date.UTC(y, m, 1) / 1000 - axis.offset;
      if (t > hi) break;
      ticks.push({ at: t, label: m === 0 || every >= 12 ? String(y) : (months[m] as string) });
    }
    m++;
  }
  return ticks;
}

/** A time as a tick label for ticks `step` seconds apart: the date where the day changes. */
function timeLabel(axis: XAxis, t: number, step: number): string {
  const d = new Date((t + axis.offset) * 1000);
  const time = clock(d, step < 60);
  if (axis.kind === "clock") return time;
  const day = `${months[d.getUTCMonth()]} ${d.getUTCDate()}`;
  const midnight = !d.getUTCHours() && !d.getUTCMinutes() && !d.getUTCSeconds();
  return step >= 86400 || midnight ? day : time;
}

/** The clock time of `d`, read in UTC, as `HH:MM`, and `HH:MM:SS` with `seconds`. */
function clock(d: Date, seconds: boolean): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${seconds ? `:${pad(d.getUTCSeconds())}` : ""}`;
}

/** An x value as the hover shows it: the full time, or the number with its unit. */
export function xLabel(axis: XAxis, v: number, unit = ""): string {
  if (axis.kind === "category") return axis.names[v] ?? "";
  if (axis.kind === "number") return `${formatValue(v)}${unit ? ` ${unit}` : ""}`;
  const d = new Date((v + axis.offset) * 1000);
  const time = clock(d, d.getUTCSeconds() !== 0);
  if (axis.kind === "clock") return time;
  const day = `${months[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
  const allDays = axis.values.every((x) => (x + axis.offset) % 86400 === 0);
  return allDays ? day : `${day} ${time}`;
}
