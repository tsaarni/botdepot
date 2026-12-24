/** The fonts of an exported page: which characters and weights its text shows in each web font, and font files with only those. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fromHtml } from "hast-util-from-html";
import subsetFont from "subset-font";
import { type Face, faceFor, fontFile, webFontFaces } from "./font-measure.ts";
import {
  type CssItem,
  type MarkupNames,
  parseCss,
  type SelectorNames,
  splitList,
  subjectNames,
} from "./page-css.ts";

type Root = ReturnType<typeof fromHtml>;
type RootContent = Root["children"][number];
type Element = Extract<RootContent, { type: "element" }>;

/** One subset of a web font, written beside the page or into it. */
export interface PageFont {
  family: string;
  /** Its file name, with a hash of the content. `face` refers to it by this name. */
  file: string;
  data: Buffer;
  /** Its `@font-face` rule. */
  face: string;
}

/** What the text in one font family needs. */
export interface FontUse {
  characters: Set<string>;
  weights: { min: number; max: number };
}

/** Text a browser can add in any font: a space, and the ellipsis of cut text. */
const ADDED = " …";
/** The numbers of an ordered list. */
const LIST_NUMBERS = "0123456789.";

/**
 * The OpenType features of the page's text: kerning, marks, what scripts require, and tabular
 * digits. The page turns ligatures and contextual alternates off, and their glyphs are many.
 */
const FEATURES = "ccmp curs kern locl mark mkmk rclt rlig rvrn tnum".split(" ");

/** The CSS properties that decide the font of text and what characters it shows. */
const PROPERTIES = ["font-family", "font-weight", "text-transform", "content"] as const;
type Property = (typeof PROPERTIES)[number];

/** A rule that sets one of `PROPERTIES`, by the class or tag of the element it styles. */
interface TextRule {
  needs: SelectorNames;
  property: Property;
  value: string;
}

/**
 * Text style of an element: every value it can have, since rules under media queries and states
 * apply at other times.
 */
interface TextStyle {
  families: string[];
  weights: number[];
  transforms: string[];
}

/** Elements that browsers make bold, or draw in their own monospace font, unless a rule says else. */
const BOLD_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6", "th"]);
const BOLDER_TAGS = new Set(["b", "strong"]);
const MONOSPACE_TAGS = new Set(["code", "kbd", "samp", "pre"]);

/** The classes and tags of a page or a shadow root, by a scan of its HTML. */
export function markupNames(html: string): MarkupNames {
  const classes = new Set<string>();
  const tags = new Set<string>();
  for (const [, tag = "", attributes = ""] of html.matchAll(
    /<([a-z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/gi,
  )) {
    tags.add(tag.toLowerCase());
    const value = /\sclass="([^"]*)"/.exec(attributes)?.[1];
    for (const name of value?.split(/\s+/) ?? []) if (name) classes.add(name);
  }
  return { classes, tags };
}

/**
 * What the text of `body` needs of each web font family, by name. `rootClass` is the class of
 * `<html>`, and `css` styles the page; shadow roots bring their own styles. Text only a system
 * font shows, such as math, is left out, and so is a family with nothing but spaces.
 */
export function fontUse(
  body: string,
  rootClass: string,
  css: readonly CssItem[],
): Map<string, FontUse> {
  const uses = new Map<string, FontUse>();
  const add = (text: string, { families, weights, transforms }: TextStyle) => {
    let shown = text;
    if (transforms.some((value) => value === "uppercase" || value === "capitalize"))
      shown += text.toUpperCase();
    if (transforms.includes("lowercase")) shown += text.toLowerCase();
    // Browsers compose a letter and a mark into one character when the font has it.
    shown += shown.normalize("NFC");
    for (const family of families) {
      if (!webFontFaces(family)) continue;
      let use = uses.get(family);
      if (!use) {
        use = {
          characters: new Set(),
          weights: { min: weights[0] ?? 400, max: weights[0] ?? 400 },
        };
        uses.set(family, use);
      }
      for (const char of shown) use.characters.add(char);
      use.weights.min = Math.min(use.weights.min, ...weights);
      use.weights.max = Math.max(use.weights.max, ...weights);
    }
  };

  const walk = (nodes: RootContent[], style: TextStyle, rules: readonly TextRule[]) => {
    for (const node of nodes) {
      if (node.type === "text" && node.value.trim()) add(node.value, style);
      if (node.type !== "element" || node.tagName === "style" || node.tagName === "script")
        continue;
      // Any other template holds what a script puts beside it.
      if (node.tagName === "template" && !node.properties.shadowRootMode) {
        walk(node.content?.children ?? [], style, rules);
        continue;
      }
      if (node.tagName === "template") {
        const shadow = node.content?.children ?? [];
        walk(shadow, style, textRules(shadow.flatMap(styleSheets), css));
        continue;
      }
      const own = elementStyle(node, style, rules, add);
      if (node.tagName === "ol") add(LIST_NUMBERS, own);
      walk(node.children, own, rules);
    }
  };

  const rules = textRules(css, css);
  const root: Element = {
    type: "element",
    tagName: "html",
    properties: { className: rootClass.split(/\s+/) },
    children: [],
  };
  const start: TextStyle = { families: [], weights: [400], transforms: [] };
  const tree: Root = fromHtml(body, { fragment: true });
  walk(tree.children, elementStyle(root, start, rules, add), rules);
  return uses;
}

/** The rules of the `<style>` elements in and below `node`. */
function styleSheets(node: RootContent): CssItem[] {
  if (node.type !== "element") return [];
  if (node.tagName !== "style") return node.children.flatMap(styleSheets);
  return parseCss(
    node.children.map((child) => (child.type === "text" ? child.value : "")).join(""),
  );
}

/** The rules of `items` that set text properties. Variables are looked up in `variables`. */
function textRules(items: readonly CssItem[], variables: readonly CssItem[]): TextRule[] {
  const values = new Map<string, string>();
  const collect = (list: readonly CssItem[]) => {
    for (const item of list) {
      if (typeof item === "object") collect(item.items);
      else {
        const [, name, value] = /^(--[\w-]+)\s*:\s*(.*)$/s.exec(item) ?? [];
        if (name && value) values.set(name, value);
      }
    }
  };
  collect(variables);

  const rules: TextRule[] = [];
  const read = (list: readonly CssItem[]) => {
    for (const rule of list) {
      if (typeof rule === "string" || /^@(font-face|keyframes|property)/.test(rule.prelude))
        continue;
      if (rule.prelude.startsWith("@")) {
        read(rule.items);
        continue;
      }
      for (const item of rule.items) {
        if (typeof item !== "string") continue;
        const colon = item.indexOf(":");
        const property = PROPERTIES.find((name) => name === item.slice(0, colon).trim());
        if (!property) continue;
        const value = item
          .slice(colon + 1)
          .trim()
          .replace(/var\(\s*(--[\w-]+)[^)]*\)/g, (whole, name) => values.get(name) ?? whole);
        for (const selector of splitList(rule.prelude)) {
          const needs = subjectNames(selector);
          if (needs.classes.length || needs.tags.length) rules.push({ needs, property, value });
        }
      }
    }
  };
  read(items);
  return rules;
}

/** The text style of `element` inside text of `parent`'s style. Generated text goes to `add`. */
function elementStyle(
  element: Element,
  parent: TextStyle,
  rules: readonly TextRule[],
  add: (text: string, style: TextStyle) => void,
): TextStyle {
  const { className, style, fontFamily, fontWeight } = element.properties;
  const classes = new Set(Array.isArray(className) ? className.map(String) : []);
  const inline = typeof style === "string" ? style : "";
  const matched = rules.filter(
    ({ needs }) =>
      needs.classes.every((name) => classes.has(name)) &&
      needs.tags.every((tag) => tag === element.tagName.toLowerCase()),
  );
  /** The values that `property` can have here; empty when the element inherits it. */
  const valuesOf = (property: Property, attribute?: unknown): string[] => {
    const own = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`).exec(inline)?.[1];
    if (own) return [own.trim()];
    const values = matched.filter((rule) => rule.property === property).map((rule) => rule.value);
    if (values.length || attribute === undefined || attribute === null) return values;
    return [String(attribute)];
  };

  const families = valuesOf("font-family", fontFamily).flatMap((value) =>
    value === "inherit" ? parent.families : [firstFamily(value)],
  );
  if (!families.length && MONOSPACE_TAGS.has(element.tagName)) families.push("monospace");

  const bolder = parent.weights.map((weight) => (weight >= 600 ? 900 : 700));
  const weights = valuesOf("font-weight", fontWeight).flatMap((value) => {
    if (value === "inherit") return parent.weights;
    if (value === "bolder") return bolder;
    const weight = value === "normal" ? 400 : value === "bold" ? 700 : Number.parseFloat(value);
    return Number.isFinite(weight) ? [weight] : [];
  });
  if (!weights.length && BOLDER_TAGS.has(element.tagName)) weights.push(...bolder);
  if (!weights.length && BOLD_TAGS.has(element.tagName)) weights.push(700);

  const transforms = valuesOf("text-transform");
  const own: TextStyle = {
    families: families.length ? families : parent.families,
    weights: weights.length ? weights : parent.weights,
    transforms: transforms.length ? transforms : parent.transforms,
  };
  for (const value of valuesOf("content"))
    for (const [, double, single] of value.matchAll(/"([^"]*)"|'([^']*)'/g)) {
      const text = cssString(double ?? single ?? "");
      if (text.trim()) add(text, own);
    }
  return own;
}

function firstFamily(list: string): string {
  return (splitList(list)[0] ?? "").replace(/^["']|["']$/g, "");
}

/** The text of a CSS string, with its `\2026` escapes read. */
function cssString(text: string): string {
  return text.replace(/\\(?:([0-9a-f]{1,6})\s?|(.))/gi, (_, code, char) =>
    code ? String.fromCodePoint(Number.parseInt(code, 16)) : char,
  );
}

/**
 * Font files with the characters and weights of `uses` only. A family is one file, plus one for
 * each other source file it takes characters from, since the web fonts come split by script. No
 * two files of a family share a character. A character no web font has is left to a system font.
 */
export async function subsetFonts(uses: ReadonlyMap<string, FontUse>): Promise<PageFont[]> {
  const fonts: PageFont[] = [];
  for (const [family, { characters, weights }] of uses) {
    const faces = webFontFaces(family) ?? [];
    const byFace = new Map<Face, string>();
    for (const char of [...ADDED, ...characters].sort()) {
      const face = faceFor(faces, char);
      if (face) byFace.set(face, (byFace.get(face) ?? "") + char);
    }
    // Browsers look in the last face first, so the order of the source stylesheet stays.
    for (const face of faces) {
      const text = byFace.get(face);
      if (text) fonts.push(await subsetFace(face, text, weights));
    }
  }
  return fonts;
}

async function subsetFace(
  face: Face,
  text: string,
  { min, max }: FontUse["weights"],
): Promise<PageFont> {
  const limit = (weight: number) =>
    Math.min(face.weights[1], Math.max(face.weights[0], Math.round(weight)));
  const range = { min: limit(min), max: limit(max) };
  // The optical size axis stays whole: diagram text is measured with it.
  const hasWeights = "wght" in fontFile(face.file).variationAxes;
  const data = await subsetFont(readFileSync(face.file), text, {
    targetFormat: "woff2",
    ...(hasWeights && { variationAxes: { wght: range }, keepFeatures: FEATURES }),
  });
  const hash = createHash("sha256").update(data).digest("hex").slice(0, 8);
  const name = path.basename(face.file, path.extname(face.file)).toLowerCase();
  const file = `${name}-${hash}.woff2`;
  const weight = range.min === range.max ? range.min : `${range.min} ${range.max}`;
  return {
    family: face.family,
    file,
    data,
    face: `@font-face{font-family:"${face.family}";font-style:normal;font-weight:${weight};font-display:swap;src:url(${file})format("woff2")}`,
  };
}
