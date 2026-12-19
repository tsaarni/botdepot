/**
 * Fonts, text measuring, wrapping, and markdown links: every text the compiler places goes
 * through here. Texts keep their `[label](target)` links until rendering; measuring, wrapping,
 * and ids use the text as drawn, with only the labels.
 */
import type { FontSpec, Measure } from "../figure/font.ts";
import { fonts } from "./style.ts";
import type { TextLine } from "./types.ts";

/** Style of one run of text: its size and weight from `fonts`, and whether it is code or muted. */
export interface TextStyle {
  size: number;
  weight: number;
  mono?: boolean;
  muted?: boolean;
}

/** A text block: its lines relative to the block's top center, and its size. */
export interface Block {
  lines: Array<Omit<TextLine, "x" | "y"> & { dy: number }>;
  w: number;
  h: number;
}

/** `[label](target)`; a target may hold balanced parentheses one level deep, as `f(1)`. */
const linkRe = /\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g;

/** A link target that is safe to open from an SVG: http, https, mailto, or a relative path. */
export const safeTarget = (target: string) =>
  /^(https?:|mailto:)/i.test(target) || !/^[a-z][a-z0-9+.-]*:/i.test(target);

/**
 * `text` as runs of drawn text, each with the target it links to. A link with an unsafe target
 * is a run with `unsafe` set and no `href`, drawn as plain text. Text without links is one run.
 */
export function linkRuns(text: string): Array<{ text: string; href?: string; unsafe?: string }> {
  const runs: Array<{ text: string; href?: string; unsafe?: string }> = [];
  let at = 0;
  for (const m of text.matchAll(linkRe)) {
    if (m.index > at) runs.push({ text: text.slice(at, m.index) });
    const [, label, target] = m as unknown as [string, string, string];
    runs.push(safeTarget(target) ? { text: label, href: target } : { text: label, unsafe: target });
    at = m.index + m[0].length;
  }
  if (at < text.length || !runs.length) runs.push({ text: text.slice(at) });
  return runs;
}

/** `text` as drawn: each link replaced by its label. */
export const plain = (text: string) => text.replace(linkRe, "$1");

/** Measures and wraps text with one injected measure. */
export class Typesetter {
  private readonly measure: Measure;
  constructor(measure: Measure) {
    this.measure = measure;
  }

  font(style: TextStyle): FontSpec {
    return { family: style.mono ? fonts.mono : fonts.sans, size: style.size, weight: style.weight };
  }

  /** The drawn width of `text`, links counted by their labels. */
  width(text: string, style: TextStyle): number {
    return this.measure(plain(text), this.font(style));
  }

  /** Lines of `text` broken at `\n` and wrapped greedily at `wrap` units (mono never wraps). */
  wrap(text: string, style: TextStyle, wrap: number): string[] {
    const out: string[] = [];
    for (const para of text.split("\n")) {
      if (style.mono || this.width(para, style) <= wrap) {
        out.push(para);
        continue;
      }
      let line = "";
      // A link's label never breaks: its spaces are held as NULs while splitting into words.
      const words = para.replace(linkRe, (m) => m.replaceAll(" ", "\0")).split(" ");
      for (const word of words.map((w) => w.replaceAll("\0", " "))) {
        const next = line ? `${line} ${word}` : word;
        if (line && this.width(next, style) > wrap) {
          out.push(line);
          line = word;
        } else line = next;
      }
      out.push(line);
    }
    return out;
  }

  /** Stack several texts, each wrapped in its style, into one block. Empty texts are skipped. */
  block(parts: Array<[string | undefined, TextStyle]>, wrap: number): Block {
    const lines: Block["lines"] = [];
    let h = 0;
    let w = 0;
    for (const [text, style] of parts) {
      if (!text) continue;
      for (const line of this.wrap(text, style, wrap)) {
        const lh = style.size * fonts.lineHeight;
        lines.push({ text: line, ...style, dy: h + lh / 2 });
        w = Math.max(w, this.width(line, style));
        h += lh;
      }
    }
    return { lines, w, h };
  }
}

/** Place a block's lines with its top center at x, y; `start` aligns them left at x instead. */
export function placeBlock(block: Block, x: number, y: number, start = false): TextLine[] {
  return block.lines.map(({ dy, ...line }) => ({ ...line, x, y: y + dy, ...(start && { start }) }));
}

/**
 * An id from a label as drawn: lowercase, letters, digits, and `_` kept, every other run one `-`.
 */
export function slug(text: string): string {
  return (
    plain(text)
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "-")
      .replace(/^-|-$/g, "") || "x"
  );
}
