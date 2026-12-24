/**
 * The hover crosshair of charts in a diagram: a rule at the nearest x value, a dot on each line,
 * a tooltip per panel listing every series there, and the x value on the axis. It draws into a
 * layer at the end of the diagram's SVG, which ignores the pointer.
 */
import { corner, fonts } from "../../../diagram-next/style.ts";
import type { ChartHover } from "../../../diagram-next/types.ts";

const NS = "http://www.w3.org/2000/svg";

/** How the hover layer looks, from the theme colors the diagram host sets. */
export const chartHoverCss = /* @__PURE__ */ [
  ".hover{pointer-events:none}",
  ".hover .xh{stroke:var(--diagram-borderControl);stroke-width:1}",
  ".hover .dot{stroke:var(--diagram-surface);stroke-width:1.5}",
  ".hover .tip{fill:var(--diagram-canvas);stroke:var(--diagram-border)}",
  `.hover text{font-size:${fonts.tick.size}px;fill:var(--diagram-textBody);dominant-baseline:central}`,
  ".hover .v{font-weight:600;fill:var(--diagram-text)}",
  ".hover .chip{fill:var(--diagram-text)}.hover .chip-t{fill:var(--diagram-canvas);font-weight:600}",
].join("");

/**
 * One of each element the layer draws and every character it can show, inside `<defs>`, so that an
 * exported page keeps the styles and font characters its script needs.
 */
export function chartHoverSample(charts: readonly ChartHover[]): string {
  if (!charts.length) return "";
  const characters = (texts: string[]) =>
    [...new Set(texts.join(""))]
      .join("")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  const series = charts.flatMap((chart) => chart.panels.flatMap((panel) => panel.series));
  const text = (name: string, shown: string[]) =>
    `<text class="${name}">${characters(shown)}</text>`;
  return [
    '<defs><g class="hover"><line class="xh"/><circle class="dot"/><rect class="tip"/><rect class="chip"/>',
    text("sans", [...series.map(({ name }) => name), "+0123456789 more"]),
    text(
      "sans v",
      series.flatMap(({ values }) => values),
    ),
    text(
      "sans chip-t",
      charts.flatMap(({ xLabels }) => xLabels),
    ),
    "</g></defs>",
  ].join("");
}

// Not in `layout`, all of which would then be in the script of an exported page.
const [pad, rowH] = [8, 17];

/**
 * Show the crosshair while the pointer is over a chart's plot in the SVG under `root`. Returns
 * the cleanup, which removes the listeners and the layer.
 */
export function attachChartHover(root: ShadowRoot, charts: ChartHover[]): () => void {
  const svg = root.querySelector("svg");
  if (!svg || !charts.length) return () => {};
  const layer = el("g", { class: "hover" });
  svg.append(layer);
  // Redraw only when the nearest x changes: drawing measures text, which forces layout.
  let shown: { chart: ChartHover; i: number; band: number } | undefined;
  const move = (event: PointerEvent) => {
    const m = svg.getScreenCTM();
    if (!m) return;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(m.inverse());
    const chart = charts.find(
      (c) => p.x >= c.x0 - 4 && p.x <= c.x1 + 4 && p.y >= c.top && p.y <= c.bottom,
    );
    const i = chart ? nearest(chart.xs, p.x) : -1;
    // A tooltip too long for its panel lists the series nearest the pointer, so a move up or
    // down redraws it too.
    const band = chart?.panels.some((pn) => pn.series.length > fitOf(pn))
      ? Math.round(p.y / rowH)
      : 0;
    if (shown?.chart === chart && shown?.i === i && shown?.band === band) return;
    shown = chart && { chart, i, band };
    layer.replaceChildren();
    if (chart) draw(svg, layer, chart, i, p.y);
  };
  const leave = () => {
    shown = undefined;
    layer.replaceChildren();
  };
  svg.addEventListener("pointermove", move);
  svg.addEventListener("pointerleave", leave);
  return () => {
    svg.removeEventListener("pointermove", move);
    svg.removeEventListener("pointerleave", leave);
    layer.remove();
  };
}

/** How many tooltip rows a panel holds, a "+N more" row included. */
function fitOf(panel: ChartHover["panels"][number]): number {
  return Math.max(2, Math.floor((panel.bottom - panel.top - 2 * pad) / rowH));
}

/** The index of the value in increasing `xs` closest to `x`. */
function nearest(xs: number[], x: number): number {
  let [lo, hi] = [0, xs.length - 1];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((xs[mid] as number) < x) lo = mid;
    else hi = mid;
  }
  return Math.abs((xs[hi] as number) - x) < Math.abs((xs[lo] as number) - x) ? hi : lo;
}

function el(name: string, attrs: Record<string, string | number>, text?: string): SVGElement {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

/** A series' drawn color: its line's stroke, else the fill of its bars or band. */
function colorOf(svg: SVGSVGElement, id: string): string {
  const sel = `[data-id="${CSS.escape(id)}"]`;
  const path = svg.querySelector(`${sel}.series path`) ?? svg.querySelector(`${sel} path`);
  if (!path) return "currentColor";
  const style = getComputedStyle(path);
  return style.stroke && style.stroke !== "none" ? style.stroke : style.fill;
}

function draw(svg: SVGSVGElement, layer: SVGElement, chart: ChartHover, i: number, py: number) {
  const cx = chart.xs[i] as number;
  layer.append(el("line", { class: "xh", x1: cx, x2: cx, y1: chart.top, y2: chart.bottom }));
  for (const panel of chart.panels) {
    const rows = panel.series
      .map((s) => ({ s, y: s.ys[i] ?? null, value: s.values[i] ?? "", color: colorOf(svg, s.id) }))
      .filter((row) => row.value);
    for (const row of rows)
      if (row.y !== null)
        layer.append(el("circle", { class: "dot", cx, cy: row.y, r: 3.5, fill: row.color }));
    if (!rows.length) continue;
    // As many rows as the panel holds, a last one saying how many are left out: those nearest
    // the pointer, then top to bottom as the lines run, bands last.
    const fit = fitOf(panel);
    const more = rows.length > fit ? rows.length - (fit - 1) : 0;
    if (more) {
      const kept = new Set(
        [...rows]
          .sort((a, b) => Math.abs((a.y ?? Infinity) - py) - Math.abs((b.y ?? Infinity) - py))
          .slice(0, fit - 1),
      );
      rows.splice(0, rows.length, ...rows.filter((row) => kept.has(row)));
    }
    rows.sort((a, b) => (a.y ?? Infinity) - (b.y ?? Infinity));
    const tip = el("g", {});
    const box = el("rect", { class: "tip", rx: corner.fragment });
    tip.append(box);
    layer.append(tip);
    const names = rows.map((row, k) => {
      const y = pad + 6 + k * rowH;
      tip.append(
        el("rect", { x: pad, y: y - 1.5, width: 10, height: 3, rx: 1.5, fill: row.color }),
      );
      const t = el("text", { class: "sans", x: pad + 16, y }, row.s.name) as SVGTextElement;
      tip.append(t);
      return t;
    });
    const values = rows.map((row, k) => {
      const t = el(
        "text",
        { class: "sans v", y: pad + 6 + k * rowH, "text-anchor": "end" },
        row.value,
      ) as SVGTextElement;
      tip.append(t);
      return t;
    });
    if (more) {
      const t = el(
        "text",
        { class: "sans", x: pad + 16, y: pad + 6 + rows.length * rowH },
        `+${more} more`,
      ) as SVGTextElement;
      tip.append(t);
      names.push(t);
    }
    const nameW = Math.max(...names.map((t) => t.getComputedTextLength()));
    const valueW = Math.max(...values.map((t) => t.getComputedTextLength()));
    const w = pad + 16 + nameW + 16 + valueW + pad;
    const h = 2 * pad - 2 + (rows.length + (more ? 1 : 0)) * rowH - 4;
    for (const t of values) t.setAttribute("x", String(w - pad));
    box.setAttribute("width", String(w));
    box.setAttribute("height", String(h));
    const x = cx + 12 + w > chart.x1 && cx - 12 - w >= chart.x0 ? cx - 12 - w : cx + 12;
    tip.setAttribute("transform", `translate(${x} ${panel.top + 4})`);
  }
  const label = chart.xLabels[i] ?? "";
  if (!label) return;
  const chip = el("g", {});
  const text = el(
    "text",
    { class: "sans chip-t", x: cx, y: chart.bottom + 15, "text-anchor": "middle" },
    label,
  ) as SVGTextElement;
  const back = el("rect", { class: "chip", y: chart.bottom + 6, height: 18, rx: corner.fragment });
  chip.append(back, text);
  layer.append(chip);
  const w = text.getComputedTextLength() + 12;
  // Kept over the plot, so a long label at either end stays inside the figure.
  const mid = Math.min(Math.max(cx, chart.x0 + w / 2), chart.x1 - w / 2);
  text.setAttribute("x", String(mid));
  back.setAttribute("x", String(mid - w / 2));
  back.setAttribute("width", String(w));
}
