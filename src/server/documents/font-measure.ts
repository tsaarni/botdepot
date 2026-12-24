/**
 * Diagram text measurement in Node with the widths a browser gives the web app's SVG text.
 * It reads the web app's Fontsource stylesheets and picks subset files as a browser does.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import * as fontkit from "fontkit";
import type { FontSpec, Measure } from "../../figure/font.ts";
import type { PlacedGlyph } from "../../figure/picture.ts";

/** The stylesheets with web fonts that `src/web/base/style/page.ts` imports. */
export const fontStylesheets = [
  "@fontsource-variable/inter/standard.css",
  "@fontsource-variable/jetbrains-mono/wght.css",
  "temml/dist/Temml-Local.css",
];

/**
 * A measure and the characters it met that no font file has. A browser draws those with a
 * system font, so their width is an estimate.
 */
export interface FontMeasure {
  measure: Measure;
  uncovered: Set<string>;
}

/** One `@font-face` of the web fonts: a file of a family and the code points it serves. */
export interface Face {
  family: string;
  /** Inclusive [first, last] code point ranges. */
  ranges: Array<[number, number]>;
  weights: [number, number];
  file: string;
}

interface Width {
  width: number;
  uncovered: string[];
}

/** Estimated width of a character no font file has, in em: the width of a CJK character. */
const uncoveredAdvance = 1;

let faces: Map<string, Face[]> | undefined;
const fonts = new Map<string, fontkit.Font>();
const instances = new Map<string, fontkit.Font>();
const widths = new Map<string, Width>();

/**
 * A new measure that records the uncovered characters of the texts it measures. Font files
 * and widths are shared between measures; each records only what it was asked to measure.
 */
export function fontMeasure(): FontMeasure {
  const uncovered = new Set<string>();
  const measure: Measure = (text, font) => {
    const key = `${font.family}|${font.weight}|${font.size}|${font.tabular ?? false}|${text}`;
    let width = widths.get(key);
    if (!width) {
      width = measureText(text, font);
      widths.set(key, width);
    }
    for (const char of width.uncovered) uncovered.add(char);
    return width.width;
  };
  return { measure, uncovered };
}

/** A run of text that one face draws, or characters no face has. */
interface Run {
  face: Face | undefined;
  text: string;
}

/** Split text into runs, each drawn by one face, as a browser picks the face for each character. */
function runsOf(text: string, spec: FontSpec): Run[] {
  const family = familyFaces(spec.family);
  const runs: Run[] = [];
  for (const char of text.replace(/[\t\n\f\r]/g, " ")) {
    const face = faceFor(family, char);
    const last = runs.at(-1);
    if (last && last.face === face) last.text += char;
    else runs.push({ face, text: char });
  }
  return runs;
}

/** Width of text in a font, with the characters no font file has. */
function measureText(text: string, spec: FontSpec): Width {
  const uncovered: string[] = [];
  let width = 0;
  for (const run of runsOf(text, spec)) {
    if (run.face) width += advance(run.face, run.text, spec);
    else {
      uncovered.push(...run.text);
      width += [...run.text].length * uncoveredAdvance * spec.size;
    }
  }
  return { width, uncovered };
}

/**
 * Text as glyphs starting at `x` with its central baseline at `y`, shaped as `fontMeasure`
 * measures it so it is exactly as wide. A character no font file has is drawn from `standIns`,
 * else as a filled box.
 */
export function textGlyphs(text: string, spec: FontSpec, x: number, y: number): PlacedGlyph[] {
  const primary = faceFor(familyFaces(spec.family), " ");
  const metrics = primary ? instance(primary, spec.weight, spec.size) : undefined;
  const baseline = metrics
    ? y + ((metrics.ascent + metrics.descent) / 2 / metrics.unitsPerEm) * spec.size
    : y + spec.size * 0.35;
  const size = spec.size;
  const placed: PlacedGlyph[] = [];
  let pen = x;
  for (const run of runsOf(text, spec)) {
    if (!run.face) {
      const d = `M${outlineNumber(size * 0.1)} ${outlineNumber(-size * 0.7)}h${outlineNumber(size * 0.8)}v${outlineNumber(size * 0.8)}h${outlineNumber(-size * 0.8)}Z`;
      for (const char of run.text) {
        const parts = standInGlyphs(char, spec, pen, baseline);
        placed.push(...(parts ?? [{ key: `box|${size}`, d, x: pen, y: baseline }]));
        pen += uncoveredAdvance * size;
      }
      continue;
    }
    const font = instance(run.face, spec.weight, size);
    const scale = size / font.unitsPerEm;
    const laid = font.layout(run.text, features(spec), script(run.text));
    laid.glyphs.forEach((glyph, i) => {
      const at = laid.positions[i];
      if (!at) return;
      const d = pathData(glyph.path.scale(scale, -scale));
      if (d)
        placed.push({
          key: `${run.face?.file}|${spec.weight}|${size}|${glyph.id}`,
          d,
          x: pen + at.xOffset * scale,
          y: baseline - at.yOffset * scale,
        });
      pen += at.xAdvance * scale;
    });
  }
  return placed;
}

/** A glyph of a stand-in: a character the fonts have, turned clockwise, and moved right and up in em. */
interface Part {
  char: string;
  turn?: boolean;
  shift?: number;
  raise?: number;
}

/**
 * Characters common in labels that the web fonts leave out, drawn from glyphs they have, on top of
 * each other. A browser draws them with a system font.
 */
const standIns: Record<string, Part[]> = {
  "→": [{ char: "↑", turn: true }],
  "←": [{ char: "↓", turn: true }],
  "↔": [
    { char: "↑", turn: true, shift: 0.13 },
    { char: "↓", turn: true, shift: -0.13 },
  ],
  "≥": [
    { char: ">", raise: 0.06 },
    { char: "−", raise: -0.34 },
  ],
  "≤": [
    { char: "<", raise: 0.06 },
    { char: "−", raise: -0.34 },
  ],
  "≠": [{ char: "=" }, { char: "/" }],
};

/** The glyphs that stand in for `char`, centered in its estimated width; undefined without any. */
function standInGlyphs(
  char: string,
  spec: FontSpec,
  x: number,
  baseline: number,
): PlacedGlyph[] | undefined {
  const { size, weight } = spec;
  return standIns[char]?.flatMap(({ char: part, turn, shift = 0, raise = 0 }) => {
    const face = faceFor(familyFaces(spec.family), part);
    if (!face) return [];
    const font = instance(face, weight, size);
    const glyph = font.glyphForCodePoint(part.codePointAt(0) ?? 0);
    const { minX, maxX, minY, maxY } = glyph.path.bbox;
    const [cx, cy] = [(minX + maxX) / 2, (minY + maxY) / 2];
    const centered = glyph.path.translate(-cx, -cy);
    const scale = size / font.unitsPerEm;
    return {
      key: `${face.file}|${weight}|${size}|${glyph.id}|${turn ? "turned" : "centered"}`,
      d: pathData((turn ? centered.rotate(-Math.PI / 2) : centered).scale(scale, -scale)),
      x: x + (uncoveredAdvance / 2 + shift) * size,
      y: baseline - cy * scale - raise * size,
    };
  });
}

const commandLetters = {
  moveTo: "M",
  lineTo: "L",
  quadraticCurveTo: "Q",
  bezierCurveTo: "C",
  closePath: "Z",
} as const;

/** A glyph's path data with coordinates to a tenth of a pixel; empty for a glyph without ink. */
function pathData(path: fontkit.Path): string {
  return path.commands
    .map(({ command, args }) => commandLetters[command] + args.map(outlineNumber).join(" "))
    .join("");
}

const outlineNumber = (value: number) => String(Math.round(value * 10) / 10 || 0);

/**
 * The face that draws a character. A browser checks the faces whose range has the character,
 * the last defined first, and takes the first whose file has a glyph for it.
 */
export function faceFor(family: Face[], char: string): Face | undefined {
  const code = char.codePointAt(0) ?? 0;
  for (let i = family.length - 1; i >= 0; i--) {
    const face = family[i] as Face;
    if (face.ranges.some(([first, last]) => code >= first && code <= last))
      if (fontFile(face.file).hasGlyphForCodePoint(code)) return face;
  }
  return undefined;
}

/** Characters that belong to a script, unlike digits, punctuation, and combining marks. */
const scriptCharacter = /[^\p{Script=Common}\p{Script=Inherited}]/u;

/**
 * Width of a run of text that one face draws, shaped with kerning and `features`.
 * Runs without letters are shaped as Latin: fontkit would kern them twice in the default script.
 */
function advance(face: Face, text: string, spec: FontSpec): number {
  const font = instance(face, spec.weight, spec.size);
  return (
    (font.layout(text, features(spec), script(text)).advanceWidth / font.unitsPerEm) * spec.size
  );
}

/** The OpenType features of a font spec: no ligatures, as the web app sets, and tabular digits. */
function features(spec: FontSpec): Record<string, boolean> {
  return { calt: false, liga: false, clig: false, ...(spec.tabular ? { tnum: true } : {}) };
}

/** The script to shape a run with: its own, or Latin for a run without letters. See `advance`. */
function script(text: string): string | undefined {
  return scriptCharacter.test(text) ? undefined : "latn";
}

/**
 * The font file at a weight and size. A browser sets `wght` to the weight and, with automatic
 * optical sizing, `opsz` to the size in pixels, each limited to the axis range.
 */
function instance(face: Face, weight: number, size: number): fontkit.Font {
  const key = `${face.file}|${weight}|${size}`;
  let font = instances.get(key);
  if (!font) {
    const base = fontFile(face.file);
    const settings: Record<string, number> = {};
    const axes = base.variationAxes;
    const set = (tag: string, value: number) => {
      const axis = axes[tag];
      if (axis) settings[tag] = Math.min(axis.max, Math.max(axis.min, value));
    };
    set("wght", Math.min(face.weights[1], Math.max(face.weights[0], weight)));
    set("opsz", size);
    font = Object.keys(settings).length > 0 ? base.getVariation(settings) : base;
    instances.set(key, font);
  }
  return font;
}

/** The font file at a path, opened once. */
export function fontFile(file: string): fontkit.Font {
  let font = fonts.get(file);
  if (!font) {
    font = fontkit.openSync(file) as fontkit.Font;
    fonts.set(file, font);
  }
  return font;
}

/** The faces of a web font family, in the order they are defined; undefined for any other family. */
export function webFontFaces(family: string): Face[] | undefined {
  faces ??= readFaces();
  return faces.get(family);
}

/** The faces of the first family in a CSS font family list. */
function familyFaces(family: string): Face[] {
  const name = family
    .split(",")[0]
    ?.trim()
    .replace(/^["']|["']$/g, "");
  const found = name === undefined ? undefined : webFontFaces(name);
  if (!found) throw new Error(`No font files for the font family ${family}`);
  return found;
}

/** The faces of every family in `fontStylesheets`, by family name. */
function readFaces(): Map<string, Face[]> {
  const require = createRequire(import.meta.url);
  const byFamily = new Map<string, Face[]>();
  for (const stylesheet of fontStylesheets) {
    const file = require.resolve(stylesheet);
    for (const face of parseFaces(readFileSync(file, "utf8"), path.dirname(file))) {
      const family = byFamily.get(face.family) ?? [];
      family.push(face);
      byFamily.set(face.family, family);
    }
  }
  return byFamily;
}

/** The normal-style `@font-face` rules in a stylesheet, with file paths resolved from `dir`. */
function parseFaces(css: string, dir: string): Face[] {
  const found: Face[] = [];
  for (const [, body = ""] of css.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const get = (name: string) => new RegExp(`${name}\\s*:\\s*([^;]+)`).exec(body)?.[1]?.trim();
    if ((get("font-style") ?? "normal") !== "normal") continue;
    const family = get("font-family")?.replace(/^["']|["']$/g, "");
    const url = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(get("src") ?? "")?.[1];
    if (!family || !url) continue;
    const [low = 400, high = low] = (get("font-weight") ?? "400")
      .split(/\s+/)
      .map((weight) => (weight === "normal" ? 400 : Number(weight)));
    found.push({
      family,
      ranges: parseUnicodeRange(get("unicode-range") ?? "U+0-10FFFF"),
      weights: [low, high],
      file: path.resolve(dir, url),
    });
  }
  return found;
}

/** `U+0000-00FF,U+0131,U+4??` as inclusive code point ranges. */
function parseUnicodeRange(value: string): Array<[number, number]> {
  return value.split(",").map((item) => {
    const range = item.trim().replace(/^U\+/i, "");
    if (range.includes("?"))
      return [
        Number.parseInt(range.replace(/\?/g, "0"), 16),
        Number.parseInt(range.replace(/\?/g, "F"), 16),
      ];
    const [first = "0", last = first] = range.split("-");
    return [Number.parseInt(first, 16), Number.parseInt(last, 16)];
  });
}
