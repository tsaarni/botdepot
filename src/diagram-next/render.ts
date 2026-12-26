/**
 * A scene as one SVG document. Elements carry their id in `data-id` and their look in classes;
 * one `<style>` maps the classes to theme colors, so the same markup serves any theme. Text is
 * `<text>`, or glyph outlines when `glyphs` is given, so a rasterizer needs no fonts.
 */
import { headCorners, lineEnd } from "../figure/arrowhead.ts";
import { GlyphWriter, type TextGlyphs } from "../figure/picture.ts";
import { chipRect } from "./geom.ts";
import { shapeDefs } from "./shapes.ts";
import {
  badgeR,
  corner,
  fonts,
  iconGrid,
  layout,
  lightPaint,
  markStroke,
  type Paint,
  page,
  tab,
  textBleed,
} from "./style.ts";
import { linkRuns, plain } from "./text.ts";
import type { Frame, Rect, Scene, Shape, Style, TextLine, Vec, Wire } from "./types.ts";

export interface RenderOptions {
  /** What to paint with; `lightPaint` by default. */
  paint?: Paint;
  /** Paint for a viewer in dark mode, in the same SVG through a `prefers-color-scheme` query. */
  darkPaint?: Paint;
  /** Glyph outlines for text, with the measure that centers them. */
  glyphs?: { place: TextGlyphs; width: (line: TextLine) => number };
  /** A text line's width, for tabs and chips sized to their text. */
  width: (line: TextLine) => number;
  icons: (name: string) => string | undefined;
  categories: string[];
}

const n = (v: number) => String(Math.round(v * 100) / 100);
/** The part of a legend entry that takes the pointer, gaps included: the web view highlights the entry's elements. */
const legendArea = ({ x, y, w, h }: Rect) =>
  `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="4" fill="none" pointer-events="all"/>`;

/** Escapes text for element content and double-quoted attributes. */
export const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** An attribute's value as `esc` escaped it, plain again. */
export const unesc = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
const pts = (ps: Vec[]) => ps.map((p) => `${n(p.x)},${n(p.y)}`).join(" ");
const rectEl = (r: Rect, rx: number, cls: string) =>
  `<rect class="${cls}" x="${n(r.x)}" y="${n(r.y)}" width="${n(r.w)}" height="${n(r.h)}"${rx ? ` rx="${n(rx)}"` : ""}/>`;

/** Writes text, with an optional halo in the background color behind it. */
type TextFn = (l: TextLine, cls?: string, halo?: boolean) => string;

/** `text` with the spaces that SVG would drop, at its start and in a row, as no-break spaces. */
const keepSpaces = (text: string) =>
  text.replace(/^ +| {2,}/g, (spaces) => "\u00a0".repeat(spaces.length));

/** The SVG document, its size, and `x` and `y`, where its top left is in the scene. */
export function renderScene(
  scene: Scene,
  area: Rect,
  opts: RenderOptions,
): { svg: string; x: number; y: number; width: number; height: number } {
  const paint = opts.paint ?? lightPaint;
  const glyphWriter = opts.glyphs ? new GlyphWriter() : undefined;
  const bounds = extent(scene, area, opts.width);
  const cat = (s: Style) => {
    const i = s.category ? opts.categories.indexOf(s.category) : -1;
    return i >= 0 && i < 4 ? ` c${i + 1}` : "";
  };
  const cls = (base: string, s: Style) =>
    `${base}${s.role && s.role !== "default" ? ` ${s.role}` : ""}${cat(s)}${s.stepOnly ? " step" : ""}`;
  /** One run of text without links. */
  const run: TextFn = (l, extra = "t", halo = false) => {
    const k = `${l.muted ? "m" : extra}`;
    if (glyphWriter && opts.glyphs) {
      const font = { family: l.mono ? fonts.mono : fonts.sans, size: l.size, weight: l.weight };
      const w = l.start ? 0 : opts.glyphs.width(l);
      const uses = glyphWriter
        .place(opts.glyphs.place(l.text, font, l.x - w / 2, l.y))
        .map((u) => `<use href="${u.href}" x="${u.x}" y="${u.y}"/>`)
        .join("");
      return `${halo ? `<g class="halo">${uses}</g>` : ""}<g class="${k}">${uses}</g>`;
    }
    const el = (c2: string) =>
      `<text class="${c2} ${l.mono ? "mono" : "sans"}" x="${n(l.x)}" y="${n(l.y)}" font-size="${l.size}" font-weight="${l.weight}"${l.start ? "" : ' text-anchor="middle"'} dominant-baseline="central">${esc(keepSpaces(l.text))}</text>`;
    return `${halo ? el("halo") : ""}${el(k)}`;
  };
  // A line with links goes run by run, each placed after the ones before it; a link is an
  // underlined accent run inside `<a>`. A run's outer spaces count in its place, not its text,
  // since SVG drops them.
  const text: TextFn = (l, extra = "t", halo = false) => {
    const runs = linkRuns(l.text);
    if (!runs.some((r) => r.href)) return run({ ...l, text: plain(l.text) }, extra, halo);
    const width = (s: string) => (s ? opts.width({ ...l, text: s }) : 0);
    const widths = runs.map((r) => width(r.text));
    let x = l.start ? l.x : l.x - widths.reduce((a, b) => a + b, 0) / 2;
    return runs
      .map((r, i) => {
        const trimmed = r.text.trim();
        const at = x + width(r.text.slice(0, r.text.length - r.text.trimStart().length));
        x += widths[i] as number;
        const piece = { ...l, text: trimmed, x: at, start: true };
        if (!trimmed) return "";
        if (!r.href) return run(piece, extra, halo);
        const uy = l.y + l.size * 0.6;
        const ul = `<path class="ul" d="M${n(at)} ${n(uy)}h${n(width(trimmed))}"/>`;
        return `<a href="${esc(r.href)}">${run({ ...piece, muted: false }, "lk", halo)}${ul}</a>`;
      })
      .join("");
  };

  const out: string[] = [];
  for (const f of scene.frames) out.push(frame(f, cls, text, opts));
  const legend = opts.categories.slice(0, 4);
  // The entries of chart legends are numbered after the categories, as `SvgDiagram.legend` lists them.
  let entry = legend.length;
  for (const d of scene.decos) {
    const tone = d.tone && !d.role && !d.category ? ` c${d.tone}` : "";
    // The tones of an animation color a `body`.
    const own = d.cls === "mark" ? ' class="body"' : "";
    const legendAttr = d.legend ? ` data-legend="${entry++}"` : "";
    const area = d.legend ? legendArea(d.legend.area) : "";
    out.push(
      `<g${d.id ? ` data-id="${esc(d.id)}"` : ""} class="${cls(d.cls, d)}${tone}${d.dashed ? " dashed" : ""}"${legendAttr}>${area}<path${own} d="${d.d}"/>${(d.lines ?? []).map((l) => text(l, "t", l.halo)).join("")}</g>`,
    );
  }
  for (const w of scene.wires) out.push(wire(w, cls, text));
  // Records clip their members to the rounded card.
  const clips = new Map<string, string>();
  for (const s of scene.shapes) if (s.kind === "record") clips.set(s.id, `clip${clips.size}`);
  for (const s of scene.shapes) out.push(shape(s, cls, text, opts, clips));
  // A record's outline and rules go over its members; badges and pins over every shape.
  for (const s of scene.shapes)
    if (s.kind === "record")
      out.push(
        `<g data-id="${esc(s.id)}" class="${cls("rim", s)}"><path class="body" d="${shapeDefs.record.outline(s.rect)}"/>${s.rules ? `<path class="rule-in" d="${s.rules}"/>` : ""}${s.role === "warning" ? badge(s.rect) : ""}</g>`,
      );
  for (const s of scene.shapes)
    if (s.role === "warning" && s.parent && !s.passive)
      out.push(`<g class="${cls("member", s)}">${badge(s.rect)}</g>`);
  for (const s of scene.shapes)
    if (s.pin) {
      const { x, y } = s.rect;
      out.push(
        `<g data-id="${esc(s.id)}" class="${cls("pinned", s)}"><circle class="pin" cx="${n(x)}" cy="${n(y)}" r="${badgeR + 1}"/>${text({ text: String(s.pin), x, y, ...fonts.tab }, "pt")}</g>`,
      );
    }
  for (const t of scene.texts) out.push(text(t));

  let height = bounds.h + 2 * page.margin;
  let legendW = 0;
  if (legend.length) {
    let x = bounds.x;
    const y = bounds.y + bounds.h + page.margin;
    legend.forEach((name, i) => {
      const line = { text: name, x: x + 20, y: y + 13, ...fonts.edge, start: true };
      const w = 20 + opts.width(line);
      const area = legendArea({ x: x - 6, y, w: w + 12, h: 26 });
      const swatch = rectEl({ x, y: y + 8, w: 14, h: 10 }, 3, `swatch c${i + 1}`);
      out.push(`<g data-legend="${i}">${area}${swatch}${text(line, "b")}</g>`);
      legendW = x + w - bounds.x;
      x += w + 20;
    });
    height += page.legendRow;
  }
  const width = Math.max(bounds.w, legendW) + 2 * page.margin;
  const hatch = `<pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="hatch-bg" width="6" height="6"/><path class="hatch-line" d="M0 0v6"/></pattern>`;
  const clipDefs = [...clips]
    .map(([id, clip]) => {
      const s = scene.shapes.find((x) => x.id === id) as Shape;
      return `<clipPath id="${clip}"><path d="${shapeDefs.record.outline(s.rect)}"/></clipPath>`;
    })
    .join("");
  const [left, top] = [bounds.x - page.margin, bounds.y - page.margin];
  const vb = `${n(left)} ${n(top)} ${n(width)} ${n(height)}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${n(width)}" height="${n(height)}"><style>${diagramCss(paint)}${opts.darkPaint ? `@media (prefers-color-scheme: dark){${diagramCss(opts.darkPaint)}}` : ""}</style><defs>${hatch}${clipDefs}</defs>${glyphWriter?.defs() ?? ""}<rect class="bg" x="${n(left)}" y="${n(top)}" width="${n(width)}" height="${n(height)}"/>${out.join("")}</svg>`;
  return { svg, x: left, y: top, width, height };
}

/** A warning badge on a rectangle's top-right corner: a circle with an exclamation mark. */
function badge(r: Rect): string {
  const x = r.x + r.w - 2;
  const y = r.y + 2;
  return `<circle class="badge" cx="${n(x)}" cy="${n(y)}" r="${badgeR}"/><path class="badge-mark" d="M${n(x)} ${n(y - 3.5)}V${n(y + 0.5)}M${n(x)} ${n(y + 3.2)}V${n(y + 3.3)}"/>`;
}

/**
 * An enclosure (dashed, rounded, with a title chip on its top edge) or a fragment (a hairline
 * frame with its operator in a corner tab, the guard beside it, and dashed `else` dividers).
 */
function frame(
  f: Frame,
  cls: (b: string, s: Style) => string,
  text: TextFn,
  opts: RenderOptions,
): string {
  const r = f.rect;
  const parts: string[] = [];
  if (!f.tab) {
    parts.push(rectEl(r, corner.enclosure, "edge"));
    const cr = chipRect(f);
    if (f.title && cr) {
      parts.push(rectEl(cr, cr.h / 2, "chip"));
      parts.push(text({ text: f.title, x: cr.x + cr.w / 2, y: r.y, ...fonts.tab }));
    }
    return `<g data-id="${esc(f.id)}" class="${cls("enclosure", f)}">${parts.join("")}</g>`;
  }
  parts.push(rectEl(r, corner.fragment, "edge"));
  const op = { text: f.tab, x: r.x + tab.padX, y: r.y + tab.textY, ...fonts.tab, start: true };
  const tw = opts.width(op) + 2 * tab.padX + tab.slant;
  for (const d of f.dividers ?? []) {
    parts.push(`<path class="divider" d="M${n(r.x)} ${n(d.y)}h${n(r.w)}"/>`);
    if (d.label)
      parts.push(
        text(
          { text: `[${d.label}]`, x: r.x + tab.padX, y: d.y + 13, ...fonts.edge, start: true },
          "t",
          true,
        ),
      );
  }
  parts.push(
    `<path class="tab" d="M${n(r.x)} ${n(r.y)}h${n(tw)}v${tab.h - tab.slant}l${-tab.slant} ${tab.slant}H${n(r.x)}Z"/>`,
  );
  parts.push(text(op));
  if (f.title)
    parts.push(
      text(
        { text: `[${f.title}]`, x: r.x + tw + 10, y: r.y + tab.textY, ...fonts.edge, start: true },
        "t",
        true,
      ),
    );
  return `<g data-id="${esc(f.id)}" class="${cls("frame", f)}">${parts.join("")}</g>`;
}

/**
 * One shape's group: replica covers, its outline or dot, detail lines, icon, text (with halos on
 * hatched spans), and a warning badge. Members of a record are clipped to the record's card.
 */
function shape(
  s: Shape,
  cls: (b: string, s: Style) => string,
  text: TextFn,
  opts: RenderOptions,
  clips: Map<string, string>,
): string {
  const def = shapeDefs[s.kind];
  const r = s.rect;
  const parts: string[] = [];
  for (let i = (s.replicas ?? 1) - 1; i > 0; i--) {
    const rr = { ...r, x: r.x + i * 5, y: r.y - i * 5 };
    parts.push(
      `<path class="cover" d="${def.outline(rr)}"/><path class="body" d="${def.outline(rr)}"/>`,
    );
  }
  const c = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  if (s.kind === "end") {
    parts.push(`<circle class="ring" cx="${n(c.x)}" cy="${n(c.y)}" r="${n(r.w / 2 - 0.75)}"/>`);
    parts.push(`<circle class="fill" cx="${n(c.x)}" cy="${n(c.y)}" r="${n(r.w / 2 - 5)}"/>`);
  } else if (s.kind === "start" || s.kind === "event") {
    parts.push(`<circle class="body" cx="${n(c.x)}" cy="${n(c.y)}" r="${n(r.w / 2)}"/>`);
  } else if (s.kind === "span" && s.look === "waiting") {
    const o = def.outline(r);
    parts.push(`<path class="hatch" d="${o}"/><path class="body" d="${o}"/>`);
  } else {
    const o = def.outline(r);
    if (o) parts.push(`<path class="body" d="${o}"/>`);
  }
  if (def.detail)
    parts.push(`<path class="detail${s.kind === "note" ? " fold" : ""}" d="${def.detail(r)}"/>`);
  if (s.icon) {
    const body = opts.icons(s.icon.name);
    const ir = s.icon.rect;
    if (body)
      parts.push(
        `<svg class="icon" x="${n(ir.x)}" y="${n(ir.y)}" width="${n(ir.w)}" height="${n(ir.h)}" viewBox="0 0 ${iconGrid} ${iconGrid}" overflow="visible">${body}</svg>`,
      );
  }
  const halo = s.look === "waiting";
  for (const l of s.lines) parts.push(text(l, "t", halo));
  if (s.role === "warning" && !s.parent && s.kind !== "record" && s.kind !== "text")
    parts.push(badge(s.kind === "event" ? { ...r, w: r.w + 6 } : r));
  const base =
    s.kind === "start" || s.kind === "event"
      ? "shape dot"
      : s.kind === "text" || s.kind === "actor"
        ? "shape bare"
        : s.kind === "record"
          ? "shape card"
          : s.parent && s.kind === "cell"
            ? "shape member"
            : `shape ${s.kind}`;
  const clip = s.parent && clips.get(s.parent);
  return `<g data-id="${esc(s.id)}" class="${cls(base, s)}${s.look ? ` ${s.look}` : ""}"${clip ? ` clip-path="url(#${clip})"` : ""}>${parts.join("")}</g>`;
}

/** The points of `w` as its line is drawn: to its arrowheads, where it has them. */
export function linePoints(w: Wire): Vec[] {
  const points = [...w.points];
  const last = points.length - 1;
  if (w.head) points[last] = lineEnd(points[last] as Vec, points[last - 1] as Vec, w.head);
  if (w.tail) points[0] = lineEnd(points[0] as Vec, points[1] as Vec, w.tail);
  return points;
}

function wire(w: Wire, cls: (b: string, s: Style) => string, text: TextFn): string {
  const points = linePoints(w);
  const parts: string[] = [];
  const headAt = (tip: Vec, from: Vec, kind: "filled" | "open") => {
    const corners = headCorners(tip, from);
    parts.push(
      kind === "filled"
        ? `<polygon class="head" points="${pts(corners)}"/>`
        : `<polyline class="open" points="${pts([corners[1], tip, corners[3]])}"/>`,
    );
  };
  if (w.head) headAt(w.points.at(-1) as Vec, w.points.at(-2) as Vec, w.head);
  if (w.tail) headAt(w.points[0] as Vec, w.points[1] as Vec, w.tail);
  const d = w.curve
    ? `M${n((points[0] as Vec).x)} ${n((points[0] as Vec).y)}Q${n((points[1] as Vec).x)} ${n((points[1] as Vec).y)} ${n((points[2] as Vec).x)} ${n((points[2] as Vec).y)}`
    : rounded(points, 6);
  parts.unshift(`<path class="line${w.dashed ? " dashed" : ""}" d="${d}"/>`);
  if (w.label) {
    const r: Rect = w.label.rect;
    parts.push(
      text({ text: w.label.text, x: r.x + r.w / 2, y: r.y + r.h / 2, ...fonts.edge }, "b", true),
    );
  }
  return `<g data-id="${esc(w.id)}" class="${cls("wire", w)}">${parts.join("")}</g>`;
}

/** A polyline with rounded corners. */
function rounded(points: Vec[], radius: number): string {
  let d = `M${n((points[0] as Vec).x)} ${n((points[0] as Vec).y)}`;
  for (let i = 1; i < points.length; i++) {
    const p = points[i] as Vec;
    const next = points[i + 1];
    if (!next) {
      d += `L${n(p.x)} ${n(p.y)}`;
      continue;
    }
    const prev = points[i - 1] as Vec;
    const r = Math.min(
      radius,
      Math.hypot(p.x - prev.x, p.y - prev.y) / 2,
      Math.hypot(next.x - p.x, next.y - p.y) / 2,
    );
    const a = toward(p, prev, r);
    const b = toward(p, next, r);
    d += `L${n(a.x)} ${n(a.y)}Q${n(p.x)} ${n(p.y)} ${n(b.x)} ${n(b.y)}`;
  }
  return d;
}

const toward = (p: Vec, q: Vec, d: number): Vec => {
  const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
  return { x: p.x + ((q.x - p.x) / len) * d, y: p.y + ((q.y - p.y) / len) * d };
};

/**
 * The bounding box of everything drawn: the laid-out area, and what reaches past it. `width`
 * measures a text line.
 */
export function extent(scene: Scene, area: Rect, width: (l: TextLine) => number): Rect {
  let [x0, y0, x1, y1] = [area.x, area.y, area.x + area.w, area.y + area.h];
  const add = (r: Rect) => {
    [x0, y0, x1, y1] = [
      Math.min(x0, r.x),
      Math.min(y0, r.y),
      Math.max(x1, r.x + r.w),
      Math.max(y1, r.y + r.h),
    ];
  };
  const addLine = (l: TextLine) => {
    const w = width(l);
    add({
      x: l.start ? l.x : l.x - w / 2,
      y: l.y - l.size / 2 - textBleed,
      w,
      h: l.size + 2 * textBleed,
    });
  };
  for (const t of scene.texts) addLine(t);
  for (const d of scene.decos) for (const l of d.lines ?? []) addLine(l);
  for (const s of scene.shapes) {
    for (const l of s.lines) addLine(l);
    if (s.pin || s.role === "warning")
      add({ x: s.rect.x - 10, y: s.rect.y - 10, w: s.rect.w + 20, h: 20 });
  }
  for (const w of scene.wires) {
    for (const p of w.points) add({ x: p.x - 4, y: p.y - 4, w: 8, h: 8 });
    if (w.label) add(w.label.rect);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The rules for every class of a diagram, in the colors and weights of a paint. */
export function diagramCss({ colors: c, stroke, dash }: Paint): string {
  // Role and category colors: each sets an ink (strokes, heads, pins) and a fill (surfaces).
  const looks: Array<[string, string, string, number?]> = [
    ["accent", c.accent as string, c.accentSurface as string, stroke.strong],
    ["warning", c.warning as string, c.warningSurface as string],
    ...[1, 2, 3, 4].map(
      (i) => [`c${i}`, c[`category${i}`], c[`category${i}Surface`]] as [string, string, string],
    ),
  ];
  const look = ([k, ink, fill, weight]: [string, string, string, number?]) =>
    [
      `.${k} .body,.${k}.rim .body,.${k} .tab{stroke:${ink}}`,
      `.${k} .body,.${k}.member .body,.swatch.${k}{fill:${fill}}.${k}.rim .body{fill:none}`,
      `.${k} .detail,.${k} .edge,.${k} .chip,.${k} .rule-in,.${k} .line,.${k} .open,.${k}.bar path,.${k}.mark path{stroke:${ink}}`,
      `.${k} .head,.${k} .pin,.${k}.dot .body{fill:${ink}}.${k}.bar path,.${k}.mark path,.${k} .tab{fill:${fill}}.swatch.${k}{stroke:${ink}}`,
      `.${k}.series path,.${k}.threshold path{stroke:${ink}}.${k}.threshold .t{fill:${ink}}`,
      `.${k}.fill path,.${k}.range path{fill:${fill}}.${k}.bars path,.${k}.strip path{fill:${ink}}`,
      weight
        ? `.${k} .body,.${k} .line,.${k} .open,.${k}.enclosure .edge,.${k}.series path{stroke-width:${weight}}`
        : "",
    ].join("");
  const line = `stroke-linecap:round;stroke-linejoin:round`;
  return [
    `.bg{fill:${c.surface}}`,
    `.t{fill:${c.text}}.m{fill:${c.textMuted}}.b{fill:${c.textBody}}.pt{fill:${c.canvas}}`,
    `.lk{fill:${c.accent}}.ul{fill:none;stroke:${c.accent};stroke-width:${stroke.hairline}}`,
    `.halo{fill:${c.surface};stroke:${c.surface};stroke-width:${markStroke.halo};stroke-linejoin:round}`,
    `.sans{font-family:${fonts.sans}}.mono{font-family:${fonts.mono}}`,
    `.body{fill:${c.surfaceRaised};stroke:${c.borderControl};stroke-width:${stroke.line};stroke-linejoin:round}`,
    `.cover{fill:${c.surface};stroke:none}`,
    `.detail{fill:none;stroke:${c.borderControl};stroke-width:${stroke.line};${line}}.fold{fill:${c.diagramShade}}`,
    `.bare .body{fill:none;stroke:none}`,
    `.dot .body{fill:${c.text};stroke:${c.surface};stroke-width:${markStroke.ring}}.ring{fill:none;stroke:${c.text};stroke-width:${stroke.line}}.fill{fill:${c.text}}`,
    `.card .body{stroke:none}.rim .body{fill:none}.rule-in{fill:none;stroke:${c.borderControl};stroke-width:${stroke.hairline}}`,
    `.member .body{fill:none}.shape.member .body{stroke:none}`,
    `.icon{color:${c.text}}`,
    `.pin{fill:${c.borderControl};stroke:${c.surface};stroke-width:${markStroke.ring}}`,
    `.badge{fill:${c.warning};stroke:${c.surface};stroke-width:${markStroke.ring}}.badge-mark{fill:none;stroke:${c.canvas};stroke-width:${markStroke.badgeMark};stroke-linecap:round}`,
    `.muted .body{stroke:${c.borderStrong};fill:none;stroke-width:${stroke.hairline}}.external .body{stroke-dasharray:${dash.dashed}}`,
    `.line{fill:none;stroke:${c.borderControl};stroke-width:${stroke.line};${line}}.dashed{stroke-dasharray:${dash.dashed}}`,
    `.head{fill:${c.borderControl}}.open{fill:none;stroke:${c.borderControl};stroke-width:${stroke.line};${line}}`,
    `.enclosure .edge{fill:none;stroke:${c.borderControl};stroke-width:${stroke.line};stroke-dasharray:${dash.dashed}}`,
    `.chip{fill:${c.surface};stroke:${c.borderControl};stroke-width:${stroke.line}}`,
    `.frame .edge{fill:none;stroke:${c.borderControl};stroke-width:${stroke.hairline}}`,
    `.tab{fill:${c.surfaceRaised};stroke:${c.borderControl};stroke-width:${stroke.hairline};stroke-linejoin:round}`,
    `.divider{fill:none;stroke:${c.borderControl};stroke-width:${stroke.hairline};stroke-dasharray:${dash.dashed}}`,
    `.lifeline path{fill:none;stroke:${c.borderControl};stroke-width:${stroke.hairline};stroke-dasharray:${dash.dotted}}`,
    `.bar path{fill:${c.surfaceHover};stroke:${c.borderControl};stroke-width:${stroke.hairline}}`,
    `.rule path{fill:none;stroke:${c.border};stroke-width:${stroke.hairline}}.tick path{fill:none;stroke:${c.border};stroke-width:${stroke.hairline};stroke-dasharray:${dash.dotted}}`,
    `.mark path{fill:${c.surfaceHover};stroke:${c.borderStrong};stroke-width:${stroke.hairline}}`,
    `.swatch{fill:${c.surfaceRaised};stroke:${c.borderControl};stroke-width:${stroke.line}}`,
    // Charts. A scrim fades the plot outside a range; the web view shows it while a step focuses the range.
    `.axis path{fill:none;stroke:${c.borderStrong};stroke-width:${stroke.hairline}}`,
    `.series path{fill:none;stroke:${c.borderControl};stroke-width:${stroke.line};${line}}`,
    `.fill path{fill:${c.surfaceHover};fill-opacity:${layout.chart.fillOpacity};stroke:none}.bars path{fill:${c.borderControl};stroke:none}`,
    // A muted fill, such as a band under an accented line, in grey strong enough to see.
    `.muted.fill path{fill:${c.borderStrong};fill-opacity:${layout.chart.mutedFillOpacity}}`,
    `.range path{fill:${c.surfaceHover};opacity:${layout.chart.rangeOpacity}}.strip path{fill:${c.borderStrong}}.scrim{pointer-events:none}.scrim path{fill:${c.surface};opacity:0}`,
    `.event path{fill:none;stroke:${c.borderControl};stroke-width:${stroke.hairline};stroke-dasharray:${dash.dashed}}`,
    `.threshold path{fill:none;stroke:${c.borderControl};stroke-width:${stroke.line};stroke-dasharray:${dash.dashed}}`,
    `.muted.series path{stroke:${c.borderStrong}}.muted.threshold .t{fill:${c.textMuted}}.muted.bars path{fill:${c.borderStrong}}`,
    ...looks.map(look),
    // Span states go last: they replace any role or category fill.
    `.shape.ready .body{fill:none;stroke-dasharray:${dash.dotted}}.shape.waiting .body{fill:none;stroke-dasharray:${dash.dashed}}.hatch{fill:url(#hatch);stroke:none}`,
    `.hatch-bg{fill:${c.surface}}.hatch-line{stroke:${c.borderStrong};stroke-width:${stroke.hairline}}`,
    `.span.ready:not(.accent):not(.warning) .body,.span.waiting:not(.accent):not(.warning) .body{stroke:${c.borderStrong}}`,
  ].join("");
}
