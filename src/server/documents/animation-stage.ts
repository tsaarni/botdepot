/**
 * Draws the stage of an animation as one SVG: the diagram it starts from, and everything a script
 * adds. For the browser it holds the items of every step, and the player only changes their
 * attributes and texts; for a still picture, those of one moment. All markup is made here.
 */

import type { EdgeSpec } from "../../diagram-next/context.ts";
import { diagramCss, esc, unesc } from "../../diagram-next/render.ts";
import { labelSpace } from "../../diagram-next/shapes.ts";
import { type colorTokens, fonts, markStroke, type Paint } from "../../diagram-next/style.ts";
import { colorProperty, themePaint } from "../../diagram-next/svg-diagram.ts";
import type { Scene, Shape, TextLine } from "../../diagram-next/types.ts";
import type { FontSpec } from "../../figure/font.ts";
import { GlyphWriter } from "../../figure/picture.ts";
import {
  type FrameItem,
  type Item,
  type RecordedRun,
  type Recording,
  stateAfter,
  type Tone,
  tones,
} from "../../figure/recording.ts";
import { crossPath, GAP_RADIUS } from "../../figure/stage-geometry.ts";
import { type GroupLook, lineShift, StagePicture } from "../../figure/stage-picture.ts";
import { type CodeKind, codeKinds, type HighlightToken } from "../../protocol/rest-api.ts";
import { pointerDrawing } from "./animation-callouts.ts";
import { type CodeColors, itemKey } from "./animation-code.ts";
import { FRAME_PADDING, looks } from "./animation-looks.ts";
import { fontMeasure, textGlyphs } from "./font-measure.ts";

/** The diagram that an animation starts from. A stage takes it drawn in the same paint. */
export interface StartingDiagram {
  svg: string;
  width: number;
  height: number;
  /** Where the picture's top left is in the scene. */
  origin: { x: number; y: number };
  scene: Scene;
  edges: EdgeSpec[];
}

/** The colors that a tone gives: lines, and what they surround. */
type Colors = Record<Tone, { line: string; fill: string; text?: string }>;

function toneColors(colors: Paint["colors"], mix: (a: string, b: string) => string): Colors {
  const color = (name: string) => colors[name] as string;
  const pair = (name: string) => ({ line: color(name), fill: color(`${name}Surface`) });
  return {
    accent: pair("accent"),
    warning: pair("warning"),
    error: pair("error"),
    success: { line: color("success"), fill: mix(color("success"), color("surface")) },
    muted: { line: color("border"), fill: color("surface"), text: color("textMuted") },
    category1: pair("category1"),
    category2: pair("category2"),
    category3: pair("category3"),
    category4: pair("category4"),
  };
}

/** A fifth of `a` in `b`, for colors written as `#rrggbb`. */
function mixHex(a: string, b: string): string {
  const parts = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const [from, to] = [parts(a), parts(b)];
  const mixed = from.map((value, i) => Math.round(value * 0.2 + (to[i] as number) * 0.8));
  return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

/** The theme color of a kind of code. */
const codeColor = (kind: CodeKind): (typeof colorTokens)[number] =>
  `code${kind[0]?.toUpperCase()}${kind.slice(1)}` as `code${Capitalize<CodeKind>}`;
/** The class of a word of code, for its color. */
const wordClass = (kind: CodeKind) => `word-${kind}`;

const webPaint: Paint = {
  ...themePaint,
  colors: {
    ...themePaint.colors,
    ...Object.fromEntries(
      ["error", "errorSurface", "success", ...codeKinds.map(codeColor)].map((name) => [
        name,
        `var(${colorProperty(name)})`,
      ]),
    ),
  },
};

/** The outlines of a thing, which take its tone and get heavier. */
const outlines = ["body", "line", "open", "detail", "edge", "tab"];
/** How fast the dots of a flow are, in units per second. */
const FLOW_SPEED = 80;
/** The outline of a thing that spins: its dashes, and how far they are apart. */
const SPIN = { dash: "9 5", length: 14 };
const under = (parent: string, parts: readonly string[]) =>
  parts.map((part) => `${parent}>.${part}`).join(",");

/**
 * The rules for what a script adds and does, over those of diagrams. A still picture's renderer
 * knows only class and child selectors, so there is no `:not()` or `:is()` here. A class written
 * twice outweighs the role of an element.
 */
function stageCss({ colors: c, stroke, dash }: Paint, tone: Colors): string {
  const toneRules = tones.map((name) => {
    const { line, fill, text = line } = tone[name];
    const own = `.tone-${name}`;
    return [
      `${under(own + own, outlines)}{stroke:${line}}`,
      `${own}${own}>.body{fill:${fill}}${own}${own}>.head{fill:${line}}`,
      `.words${own}>.label{fill:${text}}.icon-item${own}{color:${text}}`,
      name === "muted" ? `${own}>.t,${own}>.label{fill:${text}}` : "",
    ].join("");
  });
  const toned = (kind: string, rule: string) =>
    `${tones.map((name) => `.${kind}.tone-${name}.tone-${name}>.body`).join(",")}{${rule}}`;
  return [
    // The stage has its own background, around the diagram as well.
    `.bg{fill:none}.backdrop{fill:${c.surface}}`,
    `.label{fill:${c.text}}.edge-label{fill:${c.textBody}}.words>.label{fill:${c.textMuted}}`,
    `.label-halo{fill:${c.surface};stroke:${c.surface};stroke-width:${markStroke.halo};stroke-linejoin:round}`,
    `.token>.body{fill:${c.accentSurface};stroke:${c.accent}}.icon-item{color:${c.text}}`,
    `.outline>.body{fill:none;stroke-linecap:round}.filled>.body{fill:${c.surfaceRaised}}.gap{fill:${c.surface}}`,
    `.frame-item>.body{fill:none}.frame-item>.label{fill:${c.textMuted}}.slot{fill:none;stroke:${c.borderStrong};stroke-width:${stroke.hairline};stroke-dasharray:${dash.dashed}}`,
    `.callout>.body{fill:${c.surface};stroke:${c.borderStrong}}.code-line>.body{fill:none}.pointer>.label{fill:${c.text}}`,
    `.code-line.heavy>.body{fill:${c.accentSurface}}.code-line>.side{fill:none}.code-line.heavy>.side{fill:${c.accent}}`,
    `.code-block>.body{fill:${c.canvas};stroke:${c.border}}`,
    `.stream{fill:none;stroke:${c.accent};stroke-width:6;stroke-linecap:round;visibility:hidden}.flow>.stream,.back>.stream{visibility:visible}`,
    ...toneRules,
    ...tones.map((name) => `.code-line.tone-${name}>.side{fill:${tone[name].line}}`),
    ...tones.map((name) => `.tone-${name}>.stream{stroke:${tone[name].line}}`),
    ...codeKinds.map((kind) => `.${wordClass(kind)}{fill:${c[codeColor(kind)]}}`),
    `.code-line>.body{stroke:none}.code-line.tone-muted>.label{opacity:0.45}`,
    `.spin>.body{stroke-dasharray:${SPIN.dash}}`,
    // What has no outline or no fill of its own gets none from a tone.
    ...["card", "bare", "member", "code-line"].map((kind) => toned(kind, "stroke:none")),
    ...["bare", "rim", "outline", "frame-item"].map((kind) => toned(kind, "fill:none")),
    ...tones.map((name) => `.filled.tone-${name}.tone-${name}>.body{fill:${tone[name].fill}}`),
    `${under(".heavy", outlines)},${under(".blink", outlines)}{stroke-width:${stroke.line + 0.75}}`,
    `${under(".accent.heavy", outlines)}{stroke-width:${stroke.strong + 0.75}}`,
    // The lines around the one in focus are its context, so they stay readable.
    ".dim>*{opacity:0.3}.code-line.dim>*{opacity:0.6}",
    `${under(".relabeled", ["t", "b", "halo"])},.relabeled>a{opacity:0}`,
  ].join("");
}

/** What goes on in a browser while a state lasts. The class of a thing starts and ends it. */
const motionCss = [
  "@keyframes flow{from{stroke-dashoffset:var(--gap)}to{stroke-dashoffset:0}}",
  ".stream{animation:flow var(--every) var(--after) linear infinite}.back>.stream{animation-direction:reverse}",
  `@keyframes spin{to{stroke-dashoffset:${-SPIN.length}}}.spin>.body{animation:spin 0.8s linear infinite}`,
  "@keyframes turn{to{transform:rotate(1turn)}}.icon-item.spin>svg>*{transform-origin:12px 12px;animation:turn 1.8s linear infinite}",
  "@keyframes blink{50%{opacity:0.35}}.blink{animation:blink 1.4s ease-in-out infinite}",
  "@media (prefers-reduced-motion:reduce){.stream,.spin>.body,.icon-item.spin>svg>*,.blink{animation:none}}",
].join("");

/** One line of a label. */
interface LabelLine {
  text: string;
  x: number;
  y: number;
  font: FontSpec;
  /** Its font size now, when a script gave it a text that needs a smaller one. */
  size?: number;
  /** Whether it starts at `x`, instead of having its middle there. */
  start?: boolean;
  /** Behind and in front, when there is a band of the background color around it. */
  classes: string[];
  opacity: number;
  /** Its index in its label. */
  index: number;
  /** The words of a line of code, which no step changes. */
  words?: readonly HighlightToken[];
}

/** Moves what is directly in `markup`, such as the label of an edge, with the transform `move`. */
const moved = (markup: string, move: string) =>
  move
    ? markup.replace(
        /<(a|g|text)( [\s\S]*?<\/\1>)/g,
        (_, tag, rest) => `<${tag} transform="${move}"${rest}`,
      )
    : markup;

const n = (value: number) => String(Math.round(value * 100) / 100);
const attribute = (name: string, value: string) => (value ? ` ${name}="${esc(value)}"` : "");

function groupAttributes(own: string, { classes, transform, opacity }: GroupLook): string {
  return (
    attribute("class", `${own} ${classes}`.trim()) +
    attribute("transform", transform) +
    (opacity === 1 ? "" : opacity ? ` opacity="${opacity}"` : ' visibility="hidden"')
  );
}

/** Text for a browser, which the player can change: its elements know their line and own size. */
function webText(line: LabelLine): string {
  const { text, x, y, font, size, start, classes, opacity, index, words } = line;
  const family = font.family === fonts.mono ? "mono" : "sans";
  if (words)
    return `<text class="${classes.join(" ")} ${family}" x="${n(x)}" y="${n(y)}" font-size="${font.size}" font-weight="${font.weight}" dominant-baseline="central">${words.map(webWord).join("")}</text>`;
  return classes
    .map(
      (own) =>
        `<text data-line="${index}" class="${own} ${family}" x="${n(x)}" y="${n(y)}" font-size="${size ?? font.size}"${size ? ` data-size="${font.size}"` : ""} font-weight="${font.weight}" text-anchor="${start ? "start" : "middle"}" dominant-baseline="central"${opacity === 1 ? "" : ` opacity="${opacity}"`}>${esc(text)}</text>`,
    )
    .join("");
}

const isItalic = ({ fontStyle = 0 }: HighlightToken) => (fontStyle & 1) !== 0;
const isBold = ({ fontStyle = 0 }: HighlightToken) => (fontStyle & 2) !== 0;
/** The weight of bold code, as in the app's code views. */
const BOLD = 600;
/** How far browsers slant a font without an italic, which the app's code font is: 14 degrees. */
const SLANT = Math.tan((14 * Math.PI) / 180);

/** A word in the color and style of its kind. Spaces are kept as they are written. */
function webWord(word: HighlightToken): string {
  const text = esc(word.content.replaceAll(" ", "\u00a0"));
  if (!word.kind) return text;
  const style =
    (isBold(word) ? ` font-weight="${BOLD}"` : "") + (isItalic(word) ? ' font-style="italic"' : "");
  return `<tspan class="${wordClass(word.kind)}"${style}>${text}</tspan>`;
}

/** Text as outlines, so that a picture needs no fonts. */
function outlineText(writer: GlyphWriter): (line: LabelLine) => string {
  const { measure } = fontMeasure();
  return ({ text, x, y, font: own, size, start, classes, words }) => {
    const font = size ? { ...own, size } : own;
    if (words) {
      let before = "";
      const drawn = words.map((word) => {
        const { content, kind } = word;
        const at = x + measure(before, font);
        before += content;
        const own = kind ? ` class="${wordClass(kind)}"` : "";
        const glyphs = textGlyphs(content, isBold(word) ? { ...font, weight: BOLD } : font, at, y);
        const uses = writer.place(glyphs);
        // Slanted from the baseline, which stays in place.
        const slant = isItalic(word)
          ? ` transform="matrix(1 0 ${-SLANT} 1 ${SLANT * (glyphs[0]?.y ?? y)} 0)"`
          : "";
        return `<g${own}${slant}>${uses.map((use) => `<use href="${use.href}" x="${use.x}" y="${use.y}"/>`).join("")}</g>`;
      });
      return `<g class="${classes.join(" ")}">${drawn.join("")}</g>`;
    }
    const uses = writer
      .place(textGlyphs(text, font, start ? x : x - measure(text, font) / 2, y))
      .map((use) => `<use href="${use.href}" x="${use.x}" y="${use.y}"/>`)
      .join("");
    return classes.map((own) => `<g class="${own}">${uses}</g>`).join("");
  };
}

/** Draws one stage. */
class StageDrawing {
  private readonly recording: Recording;
  private readonly picture: StagePicture;
  private readonly icons: (name: string) => string | undefined;
  private readonly text: (line: LabelLine) => string;
  private readonly colors: CodeColors;
  /** The dots on each edge or line that flows in any step. */
  private readonly dots = new Map<string, [every: number, after: number]>();
  /** The most lines that the label of each item ever has. */
  private readonly lineCounts = new Map<string, number>();

  constructor(
    recording: Recording,
    picture: StagePicture,
    icons: (name: string) => string | undefined,
    text: (line: LabelLine) => string,
    colors: CodeColors,
  ) {
    this.recording = recording;
    this.picture = picture;
    this.icons = icons;
    this.text = text;
    this.colors = colors;
    for (const { items, changes } of Object.values(recording.steps)) {
      for (const item of items) if ("label" in item) this.countLines(item.id, item.label);
      for (const change of changes)
        if ("label" in change) for (const id of change.ids) this.countLines(id, change.label);
        else if ("motion" in change && change.dots)
          for (const id of change.ids) if (!this.dots.has(id)) this.dots.set(id, change.dots);
    }
  }
  private countLines(id: string, label = "") {
    const count = label.split("\n").length;
    this.lineCounts.set(id, Math.max(count, this.lineCounts.get(id) ?? 0));
  }

  /** The dots of a flow along `d`; nothing for what never flows. */
  private stream(id: string, d: string): string {
    const [every, after] = this.dots.get(id) ?? [0, 0];
    if (!every) return "";
    const gap = n(FLOW_SPEED * every);
    // The negative delay has the dots everywhere from the start.
    return `<path class="stream" d="${d}" stroke-dasharray="0 ${gap}" stroke-dashoffset="${n(FLOW_SPEED * after)}" style="--gap:${gap};--every:${n(every)}s;--after:${n(after - every)}s"/>`;
  }

  /** The lines of an item's label around `x` and `y`, with empty ones for longer labels to come. */
  private label(item: Item, font: FontSpec, classes: string[], x = 0, y = 0): string {
    const look = this.picture.label(item.id, item);
    if (!look) return "";
    const { lines, size, opacity } = look;
    const count = Math.max(lines.length, this.lineCounts.get(item.id) ?? 0);
    return Array.from({ length: count }, (_, index) =>
      this.text({
        text: lines[index] ?? "",
        x,
        y: y + (lines[index] === undefined ? 0 : lineShift(index, lines.length)),
        font,
        ...(size && { size }),
        classes,
        opacity,
        index,
      }),
    ).join("");
  }

  /** What is inside the group of an item, and the group's own classes. */
  private inside(item: Item, step: string): [classes: string, markup: string] {
    if (item.kind === "line") {
      const { d, head, cross, label } = this.picture.line(item);
      const font = { family: fonts.sans, ...fonts.edge };
      const text = item.label
        ? this.label(item, font, ["label-halo", "label edge-label"], label.x, label.y)
        : "";
      const end =
        item.lost !== undefined
          ? `<path class="open" d="${cross}"/>`
          : item.head
            ? `<polygon class="head" points="${head}"/>`
            : "";
      return [
        "wire",
        `<path class="line${item.dashed ? " dashed" : ""}" d="${d}"/>${this.stream(item.id, d)}${end}${text}`,
      ];
    }
    if (item.kind === "pointer") {
      const { d, head, label } = pointerDrawing(item);
      const { size, weight, family } = looks.pointer;
      return [
        "words pointer",
        `<path class="line" d="${d}"/>${head && `<polygon class="head" points="${head}"/>`}${this.label(item, { size, weight, family }, ["label"], label.x, label.y)}`,
      ];
    }
    if (item.kind === "cross")
      return [
        "cut",
        `<circle class="gap" r="${GAP_RADIUS}"/><path class="open" d="${crossPath({ x: 0, y: 0 })}"/>`,
      ];
    if (item.kind === "frame") {
      const outline = (x: number, y: number, w: number, h: number, className: string) =>
        `<rect class="${className}" x="${n(x - w / 2)}" y="${n(y - h / 2)}" width="${n(w)}" height="${n(h)}" rx="5.25"/>`;
      const { size, weight, family } = looks.title;
      return [
        item.code ? "frame-item code-block" : "frame-item",
        (item.outline ? outline(0, 0, item.w, item.h, "body") : "") +
          (item.slots ?? []).map(({ x, y, w, h }) => outline(x, y, w, h, "slot")).join("") +
          this.label(item, { size, weight, family }, ["label"], 0, titleMiddle(item)),
      ];
    }
    if (item.kind === "shape")
      return [
        item.fill ? "outline filled" : "outline",
        // A length of 1 lets the player draw a share of it.
        `<path class="body${item.dashed ? " dashed" : ""}"${item.dashed ? "" : ' pathLength="1"'} d="${item.d}"/>`,
      ];
    const { w, h } = item;
    if (item.kind === "icon")
      return [
        "icon-item",
        `<svg x="${n(-w / 2)}" y="${n(-h / 2)}" width="${n(w)}" height="${n(h)}" viewBox="0 0 24 24" overflow="visible">${this.icons(item.icon) ?? ""}</svg>`,
      ];
    // The outline is inside the size of a thing.
    const [width, height] = [Math.max(0, w - 1.5), Math.max(0, h - 1.5)];
    const rect = (radius: number) =>
      `<rect class="body" x="${n(-width / 2)}" y="${n(-height / 2)}" width="${n(width)}" height="${n(height)}" rx="${n(radius)}"/>`;
    if (item.kind === "dot") return ["round", rect(width / 2)];
    const { size, weight, family, padding } = looks[item.kind];
    const font = { size, weight, family };
    if (item.kind === "code") {
      const words = this.colors.get(itemKey(step, item.id)) ?? [{ content: item.label }];
      const place = { x: (padding - w) / 2, y: 0, start: true, opacity: 1, index: 0 };
      const line = this.text({ text: item.label, font, classes: ["label"], words, ...place });
      // Its color reaches from one side of the block to the other, inside the outline.
      const wide = w + 2 * (FRAME_PADDING - 1.5);
      const band = (className: string, width: number) =>
        `<rect class="${className}" x="${n(-wide / 2)}" y="${n(-h / 2)}" width="${n(width)}" height="${n(h)}"/>`;
      return ["code-line", `${band("body", wide)}${band("side", 3)}${line}`];
    }
    const text = this.label(item, font, ["label"]);
    if (item.kind === "text") return ["words", text];
    // A note of a diagram has the class `note`.
    return [
      item.kind === "note" ? "callout" : item.kind,
      rect(item.kind === "token" ? height / 2 : 5.25) + text,
    ];
  }

  /** `key` is how the player finds it, and `step` the one that adds it. */
  item({ item, key, step }: DrawnItem): string {
    const [classes, markup] = this.inside(item, step);
    const look = this.picture.item(item);
    return `<g data-item="${esc(key)}"${groupAttributes(classes, look)}>${markup}</g>`;
  }

  /** The diagram with the looks of its parts, and new labels over those that a script changes. */
  diagram({ svg, scene }: StartingDiagram): string {
    const drawn = svg.replace(
      / data-id="([^"]*)" class="([^"]*)"/g,
      (_, id: string, own: string) =>
        ` data-id="${id}"${groupAttributes(own, this.picture.part(unesc(id)))}`,
    );
    const placed = drawn.replace(
      /(<g data-id="([^"]*)" class="wire[^>]*>)(<path class="line[^"]*") d="[^"]*"\/>((?:<poly[^>]*>)*)((?:<(a|g|text)\b[\s\S]*?<\/\6>)*)(?=<\/g>)/g,
      (whole, start: string, id: string, line: string, heads: string, label: string) => {
        const edge = this.picture.edge(unesc(id));
        if (!edge) return whole;
        let mark = 0;
        const marks = heads.replace(
          /points="[^"]*"/g,
          () => `points="${edge.marks[mark++] ?? ""}"`,
        );
        return `${start}${line} d="${edge.d}"/>${this.stream(unesc(id), edge.d)}${marks}${moved(label, edge.labelMove)}`;
      },
    );
    const changed = new Set(
      Object.values(this.recording.steps).flatMap(({ changes }) =>
        changes.flatMap((change) => ("label" in change ? change.ids : [])),
      ),
    );
    const labels = partLabels(scene);
    const fresh = [...changed].flatMap((id) => {
      const line = labels.get(id);
      if (!line) return [];
      const { lines = [""], size, opacity = 1 } = this.picture.label(id) ?? {};
      const label = { ...line, text: lines.join(" "), opacity, index: 0 };
      const text = moved(
        this.text({ ...label, ...(size && { size }) }),
        this.picture.edge(id)?.labelMove ?? "",
      );
      return `<g data-id="${esc(id)}"${groupAttributes("relabel", this.picture.part(id))}>${text}</g>`;
    });
    return placed.replace(/<\/svg>$/, (end) => fresh.join("") + end);
  }
}

/** Where a new label goes in each part of a diagram that has one: in the middle of its lines. */
function partLabels(scene: Scene): Map<string, Omit<LabelLine, "text" | "opacity" | "index">> {
  const labels = new Map<string, Omit<LabelLine, "text" | "opacity" | "index">>();
  const add = (
    id: string | undefined,
    lines: readonly TextLine[],
    classes = ["label"],
    shape?: Shape,
  ) => {
    const main = lines.filter(({ muted }) => !muted);
    const [first] = main;
    if (!id || !first || labels.has(id)) return;
    const ys = main.map(({ y }) => y);
    const { size, weight, mono } = first;
    const { x, start } = shape ? labelSpace(shape, first) : first;
    labels.set(id, {
      x,
      ...(start && { start }),
      y: (Math.min(...ys) + Math.max(...ys)) / 2,
      font: { family: mono ? fonts.mono : fonts.sans, size, weight },
      classes,
    });
  };
  for (const { id, lines } of scene.decos) add(id, lines ?? []);
  for (const { id, label } of scene.wires) {
    const { rect, text } = label ?? {};
    if (rect && text)
      add(
        id,
        [{ text, x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, ...fonts.edge }],
        ["label-halo", "label edge-label"],
      );
  }
  for (const shape of scene.shapes) add(shape.id, shape.lines, undefined, shape);
  return labels;
}

/** The middle of the title of a frame, from the center of the frame. */
const titleMiddle = ({ h, outline }: Item & FrameItem) =>
  (looks.title.height - h) / 2 + (outline ? FRAME_PADDING : 0);

/** Icons are above lines, and what travels is above all. */
const layerOf = ({ kind }: Item) =>
  ["line", "cross", "shape", "frame"].includes(kind) ? 0 : kind === "token" ? 2 : 1;

/** An item with how the player finds it and the step that adds it. */
interface DrawnItem {
  item: Item;
  key: string;
  step: string;
}

function stageSvg(
  drawing: StageDrawing,
  recording: Recording,
  items: readonly DrawnItem[],
  diagram: StartingDiagram | undefined,
  css: { diagram: string; stage: string },
  view: string,
): string {
  const { width, height, offset } = recording;
  const layers = [0, 1, 2].map(
    (layer) =>
      `<g>${items
        .filter(({ item }) => layerOf(item) === layer)
        .map((one) => drawing.item(one))
        .join("")}</g>`,
  );
  const start = diagram
    ? drawing
        .diagram(diagram)
        .replace(
          /^<svg /,
          `<svg x="${n(offset[0] + diagram.origin.x)}" y="${n(offset[1] + diagram.origin.y)}" overflow="visible" `,
        )
    : `<style>${css.diagram}</style>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view}" width="${width}" height="${height}">${start}<style>${css.stage}</style>${layers.join("")}</svg>`;
}

/**
 * The stage for the browser, painted with the page's theme, as the first run starts, or as in
 * `state`. It has every item of every step.
 */
export function webStage(
  recording: Recording,
  diagram: StartingDiagram | undefined,
  icons: (name: string) => string | undefined,
  colors: CodeColors,
  state = stateAfter(recording, recording.runs[0] as RecordedRun, 0),
): string {
  const picture = new StagePicture(recording, state);
  const drawing = new StageDrawing(recording, picture, icons, webText, colors);
  const items = Object.entries(recording.steps).flatMap(([step, { items: added }]) =>
    added.map((item) => ({ item, key: itemKey(step, item.id), step })),
  );
  const mix = (a: string, b: string) => `color-mix(in srgb,${a} 20%,${b})`;
  const css = {
    diagram: diagramCss(webPaint),
    stage: stageCss(webPaint, toneColors(webPaint.colors, mix)) + motionCss,
  };
  return stageSvg(drawing, recording, items, diagram, css, picture.view());
}

/** A picture of the stage after step `count` of `run`, 0 for the first picture, with text as outlines. */
export function stillPicture(
  recording: Recording,
  run: RecordedRun,
  count: number,
  diagram: StartingDiagram | undefined,
  icons: (name: string) => string | undefined,
  colors: CodeColors,
  paint: Paint,
): string {
  const state = stateAfter(recording, run, count);
  const writer = new GlyphWriter("s");
  const picture = new StagePicture(recording, state);
  const drawing = new StageDrawing(recording, picture, icons, outlineText(writer), colors);
  const items = [run.start, ...run.steps.slice(0, count)].flatMap((step) =>
    (recording.steps[step]?.items ?? []).map((item) => ({ item, key: item.id, step })),
  );
  const css = {
    diagram: diagramCss(paint),
    stage: stageCss(paint, toneColors(paint.colors, mixHex)),
  };
  const svg = stageSvg(drawing, recording, items, diagram, css, picture.view());
  const { left, top, width, height } = recording;
  const backdrop = `<rect class="backdrop" x="${left}" y="${top}" width="${width}" height="${height}"/>`;
  return svg.replace(/^<svg [^>]*>/, (tag) => `${tag}${writer.defs()}${backdrop}`);
}
