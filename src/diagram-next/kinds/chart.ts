/**
 * Charts: panels of series over one shared x axis of numbers, times, or categories. A series is a
 * top edge and an optional bottom edge, drawn as a line, step, area, band, or bars; a panel may
 * stack its areas and bars. The chart's marks shade x ranges and draw events across every panel,
 * and a panel's thresholds draw value lines. A panel with several series names them in a legend
 * beside its title, and `scene.charts` gives the web view what its hover crosshair needs.
 */
import { formatTick, formatValue, niceScale, readX, type XAxis, xLabel, xTicks } from "../axis.ts";
import type { Context, Json, Kind } from "../context.ts";
import { chartDataRefs } from "../data.ts";
import { chartPalette, fonts, layout, textBleed, textGap } from "../style.ts";
import type { Box, ChartHover, Deco, Scene, TextLine } from "../types.ts";
import { chartColumns } from "./chart-data.ts";
import { eventSpots, stripRows, type Taken, thresholdSpot } from "./chart-labels.ts";
import {
  type Look,
  type Mark,
  type Panel,
  readMarks,
  readPanel,
  type Series,
  type Source,
  type Values,
} from "./chart-read.ts";
import { thin } from "./chart-thin.ts";

const L = layout.chart;
// Each label but a panel's title keeps `textGap` from what it sits beside; these spacings follow from it.
/** The middle of a label in `font` that hangs above or below the edge at `y`. */
const above = (y: number, font: { size: number }) => y - textGap - font.size / 2;
const below = (y: number, font: { size: number }) => y + textGap + font.size / 2;
/** A panel's title row, from its top to the plot, clear of the top tick label. */
const titleH = fonts.tick.size / 2 + L.titleGap + fonts.label.size + textBleed;
/** The step between legend rows, and between event label rows. */
const legendRowH = fonts.label.size + textGap;
const eventRowH = fonts.edge.size + textGap;
/** A strip row: a range's label over its bar, and the gap to the next row. */
const stripRowH = fonts.small.size + textGap + L.stripBar + textGap;
const chartKeys = ["x", "xUnit", "marks", "width"];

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
      typeof spec.x === "string" ? chartColumns(id, spec.x, chartDataRefs(spec), ctx) : undefined;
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
    const several = list.length > 1;
    const source: Source = { axis, columns, data: spec.data, known: new Map(), several };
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

/**
 * Colors for series without a role or category, panel by panel: palette tones in order, skipping
 * those the panel's other series hold, or muted when the panel accents a series, so the accent
 * stands out; a lone series greys when another panel accents one. Tones that look like a role
 * color in view go last: the chart's accent and its marks' roles, and the panel's thresholds and
 * series. A series in several panels keeps the look its first panel gave it. Past four tones in a
 * panel the rest turn muted, with a warning.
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
    // A series with a category draws in that category's palette color, which no tone repeats.
    for (const s of p.series) {
      const c = s.look.style.category;
      const i = c ? ctx.categories.indexOf(c) : -1;
      if (i >= 0 && i < tones.length) held.add(i + 1);
    }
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
  const tickLabels = scale.ticks.map((t) => formatTick(t, scale.step, top));
  const last = tickLabels.length - 1;
  if (p.unit && last >= 0) tickLabels[last] = `${tickLabels[last]} ${p.unit}`;
  return { ...scale, labels: tickLabels };
}

/** A panel's plot as placed: where x and y values go, the y of zero, and the plot's edges. */
interface Plot {
  xs: number[];
  xAt: (v: number) => number;
  yAt: (v: number) => number;
  zero: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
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
  // Panels with the same series share one legend above them all.
  const names = (p: Panel) => p.series.map((s) => s.name).join("\n");
  const shared =
    laid.length > 1 &&
    (laid[0]?.series.length ?? 0) > 1 &&
    laid.every((p) => names(p) === names(laid[0] as Panel));
  // A series drawn differently across panels shows a line swatch.
  const legendOf: Panel | undefined = shared
    ? {
        ...(laid[0] as Panel),
        title: "",
        series: (laid[0] as Panel).series.map((s, i) => ({
          ...s,
          as: laid.every((p) => p.series[i]?.as === s.as) ? s.as : "line",
        })),
      }
    : undefined;
  const legendRows = legendOf ? titleRow(legendOf, 0, 0, width, ctx).rows : 0;
  const legendH = legendRows ? legendRows * legendRowH + L.panelGap / 2 : 0;
  const rows = laid.map((p) => titleRow(shared ? { ...p, series: [] } : p, 0, 0, width, ctx));
  const titleW = Math.max(...rows.map((t) => t.titleW));
  if (titleW > width)
    ctx.warn(
      "chart-width",
      `${id}: a title needs ${Math.round(titleW)} units, but the chart is ${Math.round(width)} wide. Shorten the title, or raise "width".`,
      [id],
    );
  const unitW = plotW / (hi - lo);
  const slotW = step * unitW;
  if (category) {
    const wide = axis.names.filter((n) => ctx.ts.width(n, fonts.tick) > slotW - L.nameInset);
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
  let y = legendH + (stripRowsUsed ? stripRowsUsed * stripRowH - textGap + L.stripGap : 0);
  for (const [pi, p] of laid.entries()) {
    if (p.title || (!shared && p.series.length > 1))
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
      // The scrim fades the strip and plots, never the shared legend above them.
      const scrimTop = oy + legendH;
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
        const sy = oy + legendH + place.row * stripRowH;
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
          d:
            rect(x0, scrimTop, a - x0, bottom - scrimTop) +
            rect(b, scrimTop, x1 - b, bottom - scrimTop),
        });
      }
      // Pointing at a series keeps the limits, which it is compared with.
      const limits = laid.flatMap((p) => p.thresholds.map((t) => t.id));
      const drawn = { scene, decos, limits };
      if (legendOf) titleRow(legendOf, ox, oy + fonts.label.size / 2, width, ctx, drawn);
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
        const plot: Plot = { xs, xAt, yAt, zero, x0, x1, y0: oy + p.y0, y1: oy + p.y1 };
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
          shared ? { ...p, series: [] } : p,
          ox,
          oy + p.y0 - (fonts.tick.size + fonts.label.size) / 2 - L.titleGap - lines * legendRowH,
          width,
          ctx,
          drawn,
        );
        for (const s of p.series)
          if (s.as === "band" || s.as === "area")
            decos.push({
              id: s.id,
              cls: "fill",
              d: fillPath(xs, s, xAt, yAt, zero),
              ...lookOf(s.look),
            });
        // What a threshold label must not cover: bars and their value labels.
        const taken: Taken[] = [];
        decos.push(...barDecos(p, plot, slotW, category, taken, ctx));
        decos.push(...thresholdDecos(p, plot, taken, ctx));
        for (const s of p.series)
          if (s.as !== "band" && s.as !== "bar")
            decos.push({
              id: s.id,
              cls: "series",
              d: linePath(xs, s.hi, xAt, yAt, s.as === "step"),
              ...lookOf(s.look),
            });
        hover.panels.push(hoverPanel(p, plot));
      });
      decos.push(
        ...eventDecos(
          events,
          xAt,
          x0,
          x1,
          top,
          laid.map((p) => [oy + p.y0, oy + p.y1]),
          ctx,
        ),
      );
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
 * A panel's bars, one deco per series: side by side in each x value's slot, or one stacked bar,
 * with value labels over category bars when they fit. Adds each bar and value label to `taken`.
 */
function barDecos(
  p: Panel,
  { xs, xAt, yAt, zero }: Plot,
  slotW: number,
  category: boolean,
  taken: Taken[],
  ctx: Context,
): Deco[] {
  const barSeries = p.series.filter((s) => s.as === "bar");
  const stack = p.stack;
  // Bars side by side share their slot, each at most `barMax` wide; a stack is one bar.
  const n = stack ? 1 : Math.max(1, barSeries.length);
  const bw = Math.min((slotW * L.barFill) / n, L.barMax);
  const groupW = bw * n;
  const room = n > 1 ? bw + L.valueOverhang : slotW - L.valueInset;
  return barSeries.map((s, j): Deco => {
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
      taken.push({ x: bx, y: ya, w: bw, h: yb - ya });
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
          x: line.x - tw / 2,
          y: line.y - h,
          w: tw,
          h: 2 * h,
          drop: () => {
            lines.splice(lines.indexOf(line), 1);
            box.dropped = true;
          },
        };
        taken.push(box);
      }
    });
    return { id: s.id, cls: "bars", d, lines, ...lookOf(s.look) };
  });
}

/**
 * A panel's threshold lines with their labels, placed clear of `taken`. A line breaks around the
 * bar value labels it would pass within `textGap` of.
 */
function thresholdDecos(p: Panel, plot: Plot, taken: Taken[], ctx: Context): Deco[] {
  const { x0, x1 } = plot;
  return p.thresholds.map((t): Deco => {
    const ty = plot.yAt(t.from);
    const text = `${t.look.label} ${formatValue(t.from)}${p.unit ? ` ${p.unit}` : ""}`;
    const spot = thresholdSpot(ctx.ts.width(text, fonts.legend), ty, plot, taken);
    const breaks = taken
      .filter((q) => q.drop && !q.dropped && q.y - textGap < ty && ty < q.y + q.h + textGap)
      .map((q) => [q.x - textGap, q.x + q.w + textGap] as const)
      .sort((a, b) => a[0] - b[0]);
    let d = "";
    let from = x0;
    for (const [a, b] of breaks) {
      if (a > from) d += `M${r(from)} ${r(ty)}H${r(a)}`;
      from = Math.max(from, b);
    }
    if (from < x1) d += `M${r(from)} ${r(ty)}H${r(x1)}`;
    return {
      id: t.id,
      cls: "threshold",
      d,
      lines: [{ text, x: spot.x, y: spot.y, ...fonts.legend, start: true, halo: true }],
      ...lookOf(t.look),
    };
  });
}

/** What the hover shows of a panel: each series' point positions and values. */
function hoverPanel(p: Panel, { yAt, y0, y1 }: Plot): ChartHover["panels"][number] {
  return {
    top: y0,
    bottom: y1,
    series: p.series.map((s) => ({
      id: s.id,
      name: s.name,
      // No dot on bands, nor on bars, which may sit beside the crosshair.
      ys: s.hi.map((v) =>
        typeof v !== "number" || s.as === "band" || s.as === "bar" ? null : r1(yAt(v)),
      ),
      values: s.shown,
    })),
  };
}

/**
 * A panel's title row: the title in bold, then a legend of its series, each with a swatch as it
 * draws: a stroke for lines, a square for bars and bands. The legend wraps onto more rows,
 * `legendRowH` apart, to stay within `maxW`. Without `drawn` it only measures. Each entry
 * highlights its series and the `limits`. Returns the number of rows and the title's width.
 */
function titleRow(
  p: Panel,
  x: number,
  y: number,
  maxW: number,
  ctx: Context,
  drawn?: { scene: Scene; decos: Deco[]; limits: string[] },
): { rows: number; titleW: number } {
  const width = (text: string, font: typeof fonts.label) => ctx.ts.width(text, font);
  const start = x;
  if (p.title) {
    drawn?.scene.texts.push({ text: p.title, x, y, ...fonts.label, start: true });
    x += width(p.title, fonts.label);
  }
  const titleW = x - start;
  if (p.title) x += L.legendGap;
  let row = 0;
  const { named, others } = legend(p);
  const muted = others ? p.series.filter((s) => s.look.style.role === "muted") : [];
  const rest = muted.slice(0, 1).map((s) => ({ ...s, id: "", name: `${others} others` }));
  const { swatch, square } = L;
  for (const s of [...named, ...rest]) {
    const w = swatch + textGap + width(s.name, fonts.legend);
    if (x > start && x + w > start + maxW) {
      row++;
      x = start;
    }
    const ly = y + row * legendRowH;
    const line = s.as !== "bar" && s.as !== "band";
    drawn?.decos.push({
      ...(s.id && { id: s.id }),
      cls: line ? "series" : s.as === "bar" ? "bars" : "fill",
      d: line
        ? `M${r(x)} ${r(ly)}h${swatch}`
        : rect(x + (swatch - square) / 2, ly - square / 2, square, square),
      lines: [{ text: s.name, x: x + swatch + textGap, y: ly, ...fonts.legend, start: true }],
      ...lookOf({ ...s.look, label: s.name }),
      legend: {
        elements: [...(s.id ? [s.id] : muted.map((m) => m.id)), ...drawn.limits],
        area: { x: x - 6, y: ly - legendRowH / 2, w: w + 12, h: legendRowH },
      },
    });
    x += w + L.legendItemGap;
  }
  return { rows: row + 1, titleW };
}

/** Event lines across the plot, their labels at its top as `eventSpots` places them. */
function eventDecos(
  events: Mark[],
  xAt: (v: number) => number,
  x0: number,
  x1: number,
  top: number,
  spans: [number, number][],
  ctx: Context,
): Deco[] {
  return [...eventSpots(events, xAt, x0, x1, ctx)].map(([m, spot]) => ({
    id: m.id,
    cls: "event",
    d: spans.map(([a, b]) => `M${r(xAt(m.from))} ${r(a)}V${r(b)}`).join(""),
    lines: [
      {
        text: m.look.label,
        x: spot.x,
        y: below(top, fonts.edge) + spot.row * eventRowH,
        ...fonts.edge,
        start: true,
        halo: true,
      },
    ],
    ...lookOf(m.look),
  }));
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
