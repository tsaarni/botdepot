/**
 * Charts: panels of series over one shared x axis. Over numbers and times, series draw as lines,
 * steps, areas, and bands; over categories, as grouped bars. The chart's marks shade x ranges and
 * draw events across every panel; a panel's marks draw thresholds. Lines carry their name at
 * their end, and `scene.charts` gives the web view what its hover crosshair needs.
 */
import {
  formatTick,
  formatValue,
  niceScale,
  position,
  readX,
  type XAxis,
  xLabel,
  xTicks,
} from "../axis.ts";
import type { Context, Json, Kind } from "../context.ts";
import { fonts, layout } from "../style.ts";
import { slug } from "../text.ts";
import type { Box, ChartHover, Deco, Style, TextLine } from "../types.ts";

const L = layout.chart;
const drawAs = ["line", "step", "area", "bar"] as const;
type As = (typeof drawAs)[number] | "band";
const panelKeys = ["series", "title", "unit", "marks", "height", "zero", "as"];
const seriesKeys = ["y", "from", "to", "as", "dashed"];
/** Category palette colors in the order series without a role or category take them. */
const tones = [2, 1, 3, 4];
/** End labels and event labels. */
const labelFont = { ...fonts.edge, weight: 600 };
const markFont = fonts.edge;

type Values = Array<number | null>;

interface Series {
  id: string;
  name: string;
  as: As;
  /** The values, or a band's lower edge. */
  y: Values;
  /** A band's upper edge; empty for other series. */
  to: Values;
}

interface Threshold {
  id: string;
  y: number;
  label: string;
}

interface Panel {
  title?: string;
  unit?: string;
  series: Series[];
  thresholds: Threshold[];
  height: number;
  zero?: boolean;
  /** Laid out: the value scale, tick labels, and the plot's top and bottom inside the box. */
  scale: ReturnType<typeof niceScale>;
  tickLabels: string[];
  top: number;
  bottom: number;
}

interface XMark {
  id: string;
  kind: "range" | "event";
  from: number;
  to: number;
  label: string;
}

/** How a series or mark looks: its style from `set`, and its palette tone when it has none. */
interface Look {
  /** The element's name: a series name or a mark label. */
  label: string;
  style: Style;
  tone?: number;
  dashed: boolean;
}

/** Two x values of each kind, for the mark syntax in messages. */
const samples = {
  number: ["0", "60"],
  clock: ["14:00", "14:30"],
  date: ["2026-01-31T14:00Z", "2026-01-31T15:00Z"],
};

const r = (v: number) => Math.round(v * 100) / 100;
const rect = (x: number, y: number, w: number, h: number) =>
  w > 0 && h > 0 ? `M${r(x)} ${r(y)}h${r(w)}v${r(h)}h${r(-w)}Z` : "";

export const chartKind: Kind = {
  options: ["x", "xUnit", "marks", "width"],
  build(id, spec, ctx) {
    const empty: Box = { w: 0, h: 0, ids: [id], place() {} };
    const axis = readX(spec.x);
    if (typeof axis === "string") {
      ctx.error("chart-x", `${id}: ${axis}`, [id]);
      return empty;
    }
    const looks = new Map<string, Look>();
    const panels = readPanels(id, spec, axis, ctx, looks);
    if (!panels.length) return empty;
    const marks = readMarks(id, spec, axis, panels, ctx, looks);
    paint(id, panels, looks, ctx);
    const width = ctx.positive(spec, "width", L.width, id);
    const xUnit = typeof spec.xUnit === "string" ? spec.xUnit : "";
    const box =
      axis.kind === "category"
        ? barBox(id, axis, panels, width, looks, ctx)
        : lineBox(id, axis, xUnit, panels, marks, width, looks, ctx);
    return box;
  },
};

/** The panels of `chart`: one object, or an array of them. Their series share ids by name. */
function readPanels(
  id: string,
  spec: Json,
  axis: XAxis,
  ctx: Context,
  looks: Map<string, Look>,
): Panel[] {
  const list = Array.isArray(spec.chart) ? spec.chart : [spec.chart];
  const ids = new Map<string, string>();
  const panels: Panel[] = [];
  const n = axis.values.length;
  list.forEach((raw, i) => {
    const where = list.length > 1 ? `${id} panel ${i + 1}` : id;
    const ps = ctx.object(raw, where);
    if (!ps) return;
    ctx.checkKeys(ps, panelKeys, where);
    const entries = Object.entries(ctx.object(ps.series, `${where}.series`) ?? {});
    if (!entries.length) {
      ctx.error("chart-series", `${where} has no series: "series": {"name": [values], ...}.`, [id]);
      return;
    }
    const series: Series[] = [];
    for (const [name, value] of entries) {
      let sid = ids.get(name);
      if (!sid) {
        sid = ctx.register(`${id}.${slug(name) || "series"}`, "series");
        ids.set(name, sid);
      }
      const own: Json = Array.isArray(value) ? { y: value } : (ctx.object(value, sid) ?? {});
      const opts = ctx.options(sid, own);
      // A series in several panels takes its look from the first; each panel's object is checked.
      if (!looks.has(sid)) {
        ctx.checkKeys(opts, seriesKeys, sid);
        looks.set(sid, { label: name, style: ctx.style(opts, sid), dashed: opts.dashed === true });
      } else ctx.checkKeys(own, seriesKeys, sid);
      const values = (v: unknown, key: string): Values => {
        if (!Array.isArray(v)) {
          ctx.error(
            "chart-series",
            `${sid}: "${key}" is an array of ${n} numbers, one per x value.`,
            [sid],
          );
          return Array(n).fill(null);
        }
        if (v.length !== n)
          ctx.error(
            "chart-length",
            `${sid}: "${key}" has ${v.length} values, but x has ${n}. Give one value per x value, null for a gap.`,
            [sid],
          );
        const bad = v.findIndex(
          (x) => x !== null && !(typeof x === "number" && Number.isFinite(x)),
        );
        if (bad >= 0)
          ctx.error(
            "chart-value",
            `${sid}: value ${bad + 1} of "${key}" is ${JSON.stringify(v[bad])}; values are numbers, or null for a gap.`,
            [sid],
          );
        return axis.values.map((_, k) => (typeof v[k] === "number" ? (v[k] as number) : null));
      };
      const band = own.from !== undefined || own.to !== undefined;
      const want = opts.as ?? ps.as;
      let as: As = axis.kind === "category" ? "bar" : "line";
      if (band) as = "band";
      else if (typeof want === "string" && (drawAs as readonly string[]).includes(want))
        as = want as As;
      else if (want !== undefined)
        ctx.error(
          "chart-as",
          `${sid}: "as" is one of ${drawAs.map((a) => `"${a}"`).join(", ")}.${ctx.near(String(want), drawAs)}`,
          [sid],
        );
      if (axis.kind === "category" && as !== "bar")
        ctx.error(
          "chart-as",
          `${sid}: x is categories, so series draw as bars. Put numbers or times on x for a ${as}.`,
          [sid],
        );
      if (axis.kind !== "category" && as === "bar")
        ctx.error(
          "chart-as",
          `${sid}: bars need categories on x, such as ["p50", "p99"]. Over numbers or times, use "step" or "area".`,
          [sid],
        );
      series.push({
        id: sid,
        name,
        as,
        y: values(band ? own.from : own.y, band ? "from" : "y"),
        to: band ? values(own.to, "to") : [],
      });
    }
    const thresholds: Threshold[] = [];
    for (const m of stringList(ps.marks, `${where}.marks`, ctx)) {
      const t = readThreshold(id, m, ctx, looks);
      if (t) thresholds.push(t);
      else
        ctx.error(
          "chart-mark",
          `"${m}": a panel's marks are thresholds, "y=250: label". Ranges and events go in the chart's "marks".`,
          [id],
        );
    }
    const height = ctx.positive(ps, "height", list.length > 1 ? L.panelHeight : L.height, where);
    if (ps.zero !== undefined && typeof ps.zero !== "boolean")
      ctx.error("type", `${where}: "zero" is true or false.`, [id]);
    panels.push({
      ...(typeof ps.title === "string" && { title: ps.title }),
      ...(typeof ps.unit === "string" && { unit: ps.unit }),
      series,
      thresholds,
      height,
      ...(typeof ps.zero === "boolean" && { zero: ps.zero }),
      scale: niceScale(0, 1, 2),
      tickLabels: [],
      top: 0,
      bottom: 0,
    });
  });
  return panels;
}

/** `value` as a list of strings, reporting anything else. */
function stringList(value: unknown, where: string, ctx: Context): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) {
    ctx.error(
      "chart-mark",
      `${where} is an array of strings, such as ["0-60: warm-up", "@90: deploy"].`,
    );
    return [];
  }
  return value as string[];
}

/** A threshold mark `y=250: label`, registered with its look; undefined for any other string. */
function readThreshold(
  chart: string,
  line: string,
  ctx: Context,
  looks: Map<string, Look>,
): Threshold | undefined {
  const m = /^y\s*=\s*([^:]+?)\s*(?::\s*(.*))?$/.exec(line.trim());
  const y = Number(m?.[1]);
  if (!m || !Number.isFinite(y)) return undefined;
  const label = (m[2] ?? "").trim();
  const id = ctx.register(`${chart}.${slug(label) || "threshold"}`, "threshold");
  looks.set(id, markLook(id, label, ctx, "warning"));
  return { id, y, label };
}

/** A mark's look from `set`, which takes only style keys; `role` when `set` gives none. */
function markLook(id: string, label: string, ctx: Context, role?: Style["role"]): Look {
  const opts = ctx.options(id);
  ctx.checkKeys(opts, [], id);
  const style = ctx.style(opts, id);
  return {
    label,
    style: role && !style.role && !style.category ? { ...style, role } : style,
    dashed: false,
  };
}

/**
 * The chart's `marks`: ranges `0-60: label` and events `@90: label` in x as `x` writes it, and
 * thresholds when there is one panel.
 */
function readMarks(
  id: string,
  spec: Json,
  axis: XAxis,
  panels: Panel[],
  ctx: Context,
  looks: Map<string, Look>,
): XMark[] {
  const marks: XMark[] = [];
  const first = axis.values[0] as number;
  const last = axis.values[axis.values.length - 1] as number;
  const at = (text: string) => {
    const t = text.trim();
    return t ? position(axis.kind === "number" ? Number(t) : t, axis.kind) : undefined;
  };
  for (const line of stringList(spec.marks, `${id}.marks`, ctx)) {
    if (/^y\s*=/.test(line.trim())) {
      if (panels.length > 1) {
        ctx.error(
          "chart-mark",
          `"${line}": with several panels, put a threshold in its panel's "marks".`,
          [id],
        );
        continue;
      }
      const t = readThreshold(id, line, ctx, looks);
      if (t) (panels[0] as Panel).thresholds.push(t);
      else ctx.error("chart-mark", `"${line}": a threshold is "y=250: label".`, [id]);
      continue;
    }
    if (axis.kind === "category") {
      ctx.error(
        "chart-mark",
        `"${line}": x is categories, so marks are only thresholds, "y=250: label".`,
        [id],
      );
      continue;
    }
    const mark = readXMark(line, at);
    if (!mark) {
      const [a, b] = samples[axis.kind as "number" | "clock" | "date"];
      ctx.error(
        "chart-mark",
        `"${line}" is no mark. A range is "${a}-${b}: label", an event "@${a}: label", a threshold "y=250: label". Write times as "x" does.`,
        [id],
      );
      continue;
    }
    if (mark.kind === "range" && mark.to <= mark.from) {
      ctx.error("chart-mark", `"${line}": the range ends before it starts.`, [id]);
      continue;
    }
    if (mark.from < first || mark.to > last)
      ctx.warn(
        "chart-mark",
        `"${line}" reaches outside x, which runs from ${xLabel(axis, first)} to ${xLabel(axis, last)}.`,
        [id],
      );
    const mid = ctx.register(`${id}.${slug(mark.label) || mark.kind}`, mark.kind);
    looks.set(mid, markLook(mid, mark.label, ctx));
    marks.push({ ...mark, id: mid });
  }
  return marks;
}

/**
 * A range `a-b: label` or an event `@t: label`, with `at` reading one x value. The label follows
 * the first colon after which the rest reads as a mark, since times hold colons too.
 */
function readXMark(
  line: string,
  at: (text: string) => number | undefined,
): Omit<XMark, "id"> | undefined {
  const s = line.trim();
  const cuts = [...s.matchAll(/:/g)].map((m) => m.index as number);
  cuts.push(s.length);
  // Longest head first: a time's seconds hold a colon, and a label may hold more.
  cuts.reverse();
  for (const cut of cuts) {
    const head = s.slice(0, cut).trim();
    const label = s.slice(cut + 1).trim();
    if (head.startsWith("@")) {
      const t = at(head.slice(1));
      if (t !== undefined) return { kind: "event", from: t, to: t, label };
      continue;
    }
    for (let i = 1; i < head.length; i++) {
      if (head[i] !== "-") continue;
      const a = at(head.slice(0, i));
      const b = at(head.slice(i + 1));
      if (a !== undefined && b !== undefined) return { kind: "range", from: a, to: b, label };
    }
  }
  return undefined;
}

/**
 * Colors for series without a role or category: palette tones in order, or muted when another
 * series is accented, so the accent stands out. Past four tones the rest turn muted, with a warning.
 */
function paint(id: string, panels: Panel[], looks: Map<string, Look>, ctx: Context) {
  const order = [...new Set(panels.flatMap((p) => p.series.map((s) => s.id)))];
  const accent = order.some((sid) => looks.get(sid)?.style.role === "accent");
  const grey: string[] = [];
  let next = 0;
  for (const sid of order) {
    const look = looks.get(sid) as Look;
    if (look.style.role || look.style.category) continue;
    if (!accent && next < tones.length) look.tone = tones[next++];
    else {
      look.style = { ...look.style, role: "muted" };
      if (!accent) grey.push(sid);
    }
  }
  if (grey.length)
    ctx.warn(
      "chart-colors",
      `${id} has ${order.length} series and four colors, so ${grey.join(", ")} turn grey. Accent the series the text is about ("set": {"${order[0]}": {"role": "accent"}}) to grey the rest, or split them into panels.`,
      grey,
    );
}

/** A deco's look fields for an element id. */
const lookOf = (looks: Map<string, Look>, id: string) => {
  const look = looks.get(id);
  return {
    ...(look?.label && { label: look.label }),
    ...look?.style,
    ...(look?.tone && { tone: look.tone }),
    ...(look?.dashed && { dashed: true }),
  };
};

/** Each panel's value scale and tick labels; areas and bars start from zero. */
function scalePanels(panels: Panel[], count: (p: Panel) => number) {
  for (const p of panels) {
    const vals = p.series.flatMap((s) => [...s.y, ...s.to]).filter((v): v is number => v !== null);
    vals.push(...p.thresholds.map((t) => t.y));
    if (!vals.length) vals.push(0);
    let min = Math.min(...vals);
    let max = Math.max(...vals);
    const fills = p.series.some((s) => s.as === "area" || s.as === "bar");
    // A line may float, but one close to zero reads better from zero.
    const zero =
      fills || (p.zero ?? (min >= 0 ? min <= max / 2 : max <= 0 ? max >= min / 2 : true));
    if (zero) [min, max] = [Math.min(0, min), Math.max(0, max)];
    p.scale = niceScale(min, max, count(p));
    const top = Math.max(Math.abs(p.scale.lo), Math.abs(p.scale.hi));
    p.tickLabels = p.scale.ticks.map((t) => formatTick(t, p.scale.step, top));
  }
}

/** Panels title row: the title in bold, then the unit, muted. */
function titleLines(p: Panel, x: number, y: number, ctx: Context): TextLine[] {
  const lines: TextLine[] = [];
  if (p.title) lines.push({ text: p.title, x, y, ...fonts.label, start: true });
  if (p.unit) {
    const at = p.title ? x + ctx.ts.width(p.title, fonts.label) + 6 : x;
    lines.push({ text: p.unit, x: at, y, ...fonts.small, start: true, muted: true });
  }
  return lines;
}

/** Lines, steps, areas, and bands over numbers or times, in stacked panels. */
function lineBox(
  id: string,
  axis: XAxis,
  xUnit: string,
  panels: Panel[],
  marks: XMark[],
  width: number,
  looks: Map<string, Look>,
  ctx: Context,
): Box {
  const xs = axis.values;
  let [lo, hi] = [xs[0] as number, xs[xs.length - 1] as number];
  if (hi <= lo) [lo, hi] = [lo - 0.5, hi + 0.5];
  scalePanels(panels, (p) => Math.max(2, Math.round(p.height / L.yTickGap)));
  const tickW = Math.max(
    0,
    ...panels.flatMap((p) => p.tickLabels.map((t) => ctx.ts.width(t, fonts.tick))),
  );
  const named = (p: Panel) => p.series.length > 1;
  const nameW = Math.max(
    0,
    ...panels.flatMap((p) =>
      named(p) ? p.series.map((s) => ctx.ts.width(s.name, labelFont)) : [],
    ),
  );
  const left = tickW + L.labelPad;
  const right = nameW ? nameW + L.labelPad + 4 : L.labelPad;
  const plotW = width - left - right;
  if (plotW < 240)
    ctx.warn(
      "chart-width",
      `${id}: tick and end labels leave ${Math.round(plotW)} units for the plot. Shorten series names, or raise "width".`,
      [id],
    );
  const ranges = marks.filter((m) => m.kind === "range");
  const events = marks.filter((m) => m.kind === "event");
  let y = ranges.length ? L.stripH : 0;
  for (const p of panels) {
    if (p.title || p.unit) y += L.titleH;
    p.top = y;
    p.bottom = y + p.height;
    y = p.bottom + L.panelGap;
  }
  const lastPanel = panels[panels.length - 1] as Panel;
  const h = lastPanel.bottom + L.axisH;
  const span = (m: XMark) => ((m.to - m.from) / (hi - lo)) * plotW;
  for (const m of ranges) {
    const need = ctx.ts.width(m.label, fonts.small);
    if (m.label && need > span(m) + 4)
      ctx.warn(
        "label-fit",
        `The label of range ${m.id} needs ${Math.round(need)} units, but the range is ${Math.round(span(m))} wide. Shorten it.`,
        [m.id],
      );
  }

  return {
    w: width,
    h,
    ids: [id],
    place(scene, ox, oy) {
      const x0 = ox + left;
      const x1 = x0 + plotW;
      const xAt = (v: number) => x0 + ((v - lo) / (hi - lo)) * plotW;
      const top = oy + (panels[0] as Panel).top;
      const bottom = oy + lastPanel.bottom;
      const decos: Deco[] = [];
      const late: Deco[] = [];
      for (const m of ranges) {
        const [a, b] = [xAt(m.from), xAt(m.to)];
        const look = lookOf(looks, m.id);
        decos.push({
          id: m.id,
          cls: "range",
          d: panels.map((p) => rect(a, oy + p.top, b - a, p.height)).join(""),
          ...look,
        });
        late.push({
          id: m.id,
          cls: "strip",
          d: rect(a + 1, oy + L.stripH - L.stripBar - 7, b - a - 2, L.stripBar),
          lines: m.label
            ? [{ text: m.label, x: (a + b) / 2, y: oy + 9, ...fonts.small, muted: true }]
            : [],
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
        xs: xs.map(xAt),
        xLabels: xs.map((v) => xLabel(axis, v, xUnit)),
        panels: [],
      };
      for (const p of panels) {
        const yAt = (v: number) =>
          oy + p.bottom - ((v - p.scale.lo) / (p.scale.hi - p.scale.lo)) * p.height;
        const grid = p.scale.ticks.filter((t) => t !== 0);
        decos.push({ cls: "rule", d: grid.map((t) => `M${r(x0)} ${r(yAt(t))}H${r(x1)}`).join("") });
        if (p.scale.lo <= 0 && p.scale.hi >= 0)
          decos.push({ cls: "axis", d: `M${r(x0)} ${r(yAt(0))}H${r(x1)}` });
        p.scale.ticks.forEach((t, i) => {
          const text = p.tickLabels[i] as string;
          const w = ctx.ts.width(text, fonts.tick);
          scene.texts.push({
            text,
            x: x0 - L.labelPad - w / 2,
            y: yAt(t),
            ...fonts.tick,
            muted: true,
          });
        });
        scene.texts.push(...titleLines(p, x0, oy + p.top - L.titleH / 2 + 1, ctx));
        const base = yAt(Math.min(Math.max(0, p.scale.lo), p.scale.hi));
        // End labels: at each series' last value, pushed apart, kept beside the plot.
        const ends = named(p)
          ? p.series.flatMap((s) => {
              let i = xs.length - 1;
              while (i >= 0 && (s.y[i] === null || (s.as === "band" && s.to[i] === null))) i--;
              if (i < 0) return [];
              const v =
                s.as === "band"
                  ? ((s.y[i] as number) + (s.to[i] as number)) / 2
                  : (s.y[i] as number);
              return [{ s, y: yAt(v) }];
            })
          : [];
        ends.sort((a, b) => a.y - b.y);
        for (let i = 1; i < ends.length; i++)
          (ends[i] as { y: number }).y = Math.max(
            (ends[i] as { y: number }).y,
            (ends[i - 1] as { y: number }).y + L.labelGap,
          );
        const over = (ends[ends.length - 1]?.y ?? 0) - (oy + p.bottom);
        if (over > 0) for (const e of ends) e.y -= over;
        const endLine = (s: Series) => {
          const e = ends.find((x) => x.s === s);
          return e
            ? [
                {
                  text: s.name,
                  x: x1 + L.labelPad,
                  y: e.y,
                  ...labelFont,
                  start: true,
                  muted: s.as === "band",
                },
              ]
            : [];
        };
        for (const s of p.series) {
          if (s.as === "band" || s.as === "area")
            decos.push({
              id: s.id,
              cls: "fill",
              d: fillPath(xs, s, xAt, yAt, base),
              ...lookOf(looks, s.id),
              ...(s.as === "band" && { lines: endLine(s) }),
            });
        }
        for (const t of p.thresholds) {
          const ty = yAt(t.y);
          decos.push({
            id: t.id,
            cls: "threshold",
            d: `M${r(x0)} ${r(ty)}H${r(x1)}`,
            lines: t.label
              ? [{ text: t.label, x: x0 + 6, y: ty - 9, ...labelFont, start: true, halo: true }]
              : [],
            ...lookOf(looks, t.id),
          });
        }
        for (const s of p.series)
          if (s.as !== "band")
            decos.push({
              id: s.id,
              cls: "series",
              d: linePath(xs, s.y, xAt, yAt, s.as === "step"),
              lines: endLine(s),
              ...lookOf(looks, s.id),
            });
        hover.panels.push({
          top: oy + p.top,
          series: p.series.map((s) => ({
            id: s.id,
            name: s.name,
            ys: s.y.map((v) => (v === null || s.as === "band" ? null : yAt(v))),
            values: s.y.map((v, i) => {
              const u = p.unit ? ` ${p.unit}` : "";
              if (v === null) return "";
              if (s.as !== "band") return `${formatValue(v)}${u}`;
              const t = s.to[i];
              return t === null || t === undefined
                ? ""
                : `${formatValue(v)} – ${formatValue(t)}${u}`;
            }),
          })),
        });
      }
      // Event labels sit at the top of the plot, in rows so they do not overlap.
      const rows: Array<{ a: number; b: number; row: number }> = [];
      for (const m of [...events].sort((a, b) => a.from - b.from)) {
        const ex = xAt(m.from);
        const w = m.label ? ctx.ts.width(m.label, markFont) : 0;
        const lx = ex + 5 + w > x1 && ex - 5 - w > x0 ? ex - 5 - w : ex + 5;
        let row = 0;
        while (rows.some((q) => q.row === row && q.a < lx + w + 6 && lx < q.b + 6)) row++;
        rows.push({ a: lx, b: lx + w, row });
        decos.push({
          id: m.id,
          cls: "event",
          d: `M${r(ex)} ${r(top)}V${r(bottom)}`,
          lines: m.label
            ? [
                {
                  text: m.label,
                  x: lx,
                  y: top + 10 + row * L.labelGap,
                  ...markFont,
                  start: true,
                  halo: true,
                },
              ]
            : [],
          ...lookOf(looks, m.id),
        });
      }
      const count = Math.max(2, Math.round(plotW / L.xTickGap));
      const ticks = xTicks(axis, lo, hi, count, xUnit);
      decos.push({
        cls: "axis",
        d: ticks.map((t) => `M${r(xAt(t.at))} ${r(bottom)}v${L.tickLen}`).join(""),
      });
      for (const t of ticks)
        scene.texts.push({
          text: t.label,
          x: xAt(t.at),
          y: bottom + 16,
          ...fonts.tick,
          muted: true,
        });
      scene.decos.push(...decos, ...late);
      scene.charts.push(hover);
      scene.groups[id] = [
        ...new Set([
          ...panels.flatMap((p) => p.series.map((s) => s.id)),
          ...panels.flatMap((p) => p.thresholds.map((t) => t.id)),
          // Not the ranges: focusing the chart would show their scrims and fade it.
          ...events.map((m) => m.id),
        ]),
      ];
    },
  };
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
    if (v === null || v === undefined) {
      pen = false;
      return;
    }
    const [px, py] = [r(xAt(xv)), r(yAt(v))];
    d += !pen ? `M${px} ${py}` : step ? `H${px}V${py}` : `L${px} ${py}`;
    pen = true;
  });
  return d;
}

/** An area down to `base`, or a band between its edges, one shape per run without gaps. */
function fillPath(
  xs: number[],
  s: Series,
  xAt: (v: number) => number,
  yAt: (v: number) => number,
  base: number,
): string {
  const ok = (i: number) => s.y[i] !== null && (s.as !== "band" || s.to[i] !== null);
  let d = "";
  for (let i = 0; i < xs.length; i++) {
    if (!ok(i)) continue;
    let j = i;
    while (j + 1 < xs.length && ok(j + 1)) j++;
    const run = xs.slice(i, j + 1).map((xv, k) => ({ x: xAt(xv), k: i + k }));
    const upper = run.map(
      (p) => `${r(p.x)} ${r(yAt(s.as === "band" ? (s.to[p.k] as number) : (s.y[p.k] as number)))}`,
    );
    const lower =
      s.as === "band"
        ? run.reverse().map((p) => `${r(p.x)} ${r(yAt(s.y[p.k] as number))}`)
        : [`${r(xAt(xs[j] as number))} ${r(base)}`, `${r(xAt(xs[i] as number))} ${r(base)}`];
    d += `M${[...upper, ...lower].join("L")}Z`;
    i = j;
  }
  return d;
}

/** Grouped bars over categories: one row per category, values across, a legend for several series. */
function barBox(
  id: string,
  axis: XAxis,
  panels: Panel[],
  width: number,
  looks: Map<string, Look>,
  ctx: Context,
): Box {
  const names = axis.names;
  const catW = Math.max(...names.map((n) => ctx.ts.width(n, fonts.edge)));
  const valueW = Math.max(
    0,
    ...panels.flatMap((p) =>
      p.series.flatMap((s) =>
        s.y.map((v) => (v === null ? 0 : ctx.ts.width(formatValue(v), fonts.tick))),
      ),
    ),
  );
  const left = catW + 2 * L.labelPad;
  const plotW = width - left - valueW - 2 * L.labelPad;
  if (plotW < 240)
    ctx.warn(
      "chart-width",
      `${id}: category and value labels leave ${Math.round(plotW)} units for the bars. Shorten the categories, or raise "width".`,
      [id],
    );
  scalePanels(panels, () => Math.max(2, Math.round(plotW / L.xTickGap)));
  const rowH = (p: Panel) =>
    p.series.length * L.barH + (p.series.length - 1) * L.barGap + 2 * L.rowPad;
  let y = 0;
  const legendY: number[] = [];
  for (const p of panels) {
    if (p.title || p.unit) y += L.titleH;
    legendY.push(y);
    if (p.series.length > 1) y += L.legendH;
    p.top = y;
    p.bottom = y + names.length * rowH(p);
    y = p.bottom + L.axisH + L.panelGap;
  }
  const h = y - L.panelGap;

  return {
    w: width,
    h,
    ids: [id],
    place(scene, ox, oy) {
      const x0 = ox + left;
      panels.forEach((p, pi) => {
        const { lo, hi } = p.scale;
        const xAt = (v: number) => x0 + ((v - lo) / (hi - lo)) * plotW;
        const [top, bottom] = [oy + p.top, oy + p.bottom];
        scene.texts.push(
          ...titleLines(
            p,
            ox,
            oy + p.top - (p.series.length > 1 ? L.legendH : 0) - L.titleH / 2 + 1,
            ctx,
          ),
        );
        scene.decos.push({
          cls: "rule",
          d: p.scale.ticks
            .filter((t) => t !== 0)
            .map((t) => `M${r(xAt(t))} ${r(top)}V${r(bottom)}`)
            .join(""),
        });
        if (lo <= 0 && hi >= 0)
          scene.decos.push({ cls: "axis", d: `M${r(xAt(0))} ${r(top)}V${r(bottom)}` });
        p.scale.ticks.forEach((t, i) => {
          scene.texts.push({
            text: p.tickLabels[i] as string,
            x: xAt(t),
            y: bottom + 14,
            ...fonts.tick,
            muted: true,
          });
        });
        names.forEach((name, ci) => {
          const w = ctx.ts.width(name, fonts.edge);
          scene.texts.push({
            text: name,
            x: x0 - L.labelPad - w / 2,
            y: top + (ci + 0.5) * rowH(p),
            ...fonts.edge,
          });
        });
        if (p.series.length > 1) {
          let lx = ox;
          for (const s of p.series) {
            const ly = oy + (legendY[pi] as number) + L.legendH / 2;
            scene.decos.push({
              id: s.id,
              cls: "bars",
              d: rect(lx, ly - 5, 10, 10),
              lines: [{ text: s.name, x: lx + 16, y: ly, ...fonts.edge, start: true }],
              ...lookOf(looks, s.id),
            });
            lx += 16 + ctx.ts.width(s.name, fonts.edge) + 18;
          }
        }
        p.series.forEach((s, si) => {
          let d = "";
          const lines: TextLine[] = [];
          s.y.forEach((v, ci) => {
            if (v === null) return;
            const by = top + ci * rowH(p) + L.rowPad + si * (L.barH + L.barGap);
            const [a, b] = [xAt(Math.min(0, v)), xAt(Math.max(0, v))];
            d += rect(a, by, b - a, L.barH);
            const text = formatValue(v);
            const w = ctx.ts.width(text, fonts.tick);
            // A negative bar's value goes left of it, or right of zero when the category label is there.
            const tx = v >= 0 || a - 5 - w < x0 ? b + 5 + w / 2 : a - 5 - w / 2;
            lines.push({ text, x: tx, y: by + L.barH / 2, ...fonts.tick, muted: true });
          });
          scene.decos.push({ id: s.id, cls: "bars", d, lines, ...lookOf(looks, s.id) });
        });
        for (const t of p.thresholds) {
          const tx = xAt(t.y);
          scene.decos.push({
            id: t.id,
            cls: "threshold",
            d: `M${r(tx)} ${r(top)}V${r(bottom)}`,
            lines: t.label
              ? [{ text: t.label, x: tx + 5, y: top + 8, ...labelFont, start: true, halo: true }]
              : [],
            ...lookOf(looks, t.id),
          });
        }
      });
      scene.groups[id] = [
        ...new Set(
          panels.flatMap((p) => [...p.series.map((s) => s.id), ...p.thresholds.map((t) => t.id)]),
        ),
      ];
    },
  };
}
