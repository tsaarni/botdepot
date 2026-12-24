/** A figure as a standalone SVG picture for an agent: its type, and how its text becomes reused glyph outlines. */
import type { FontSpec } from "./font.ts";

/** One glyph of a text: its outline drawn at the origin, and where the origin is placed. */
export interface PlacedGlyph {
  /** Equal keys have equal outlines: the font file, weight, size, and glyph. */
  key: string;
  /** Path data in pixels around the origin on the baseline. */
  d: string;
  x: number;
  y: number;
}

/** Text as placed glyphs, for text that starts at x with its central baseline at y. */
export type TextGlyphs = (text: string, font: FontSpec, x: number, y: number) => PlacedGlyph[];

/** A halo behind text: a stroke of the background color around each glyph. */
export interface Halo {
  color: string;
  width: number;
}

const coordinate = (value: number) => String(Math.round(value * 100) / 100);

/**
 * The glyphs of one picture: each outline is defined once in `<defs>` and drawn with `<use>`, so
 * repeated letters and halos cost a few bytes each.
 */
export class GlyphWriter {
  private readonly ids = new Map<string, string>();
  private readonly paths: string[] = [];
  private readonly prefix: string;

  /** `prefix` starts the ids of the outlines, for a picture inside another. */
  constructor(prefix = "g") {
    this.prefix = prefix;
  }

  /** The uses that draw glyphs, each with the id of its outline, which is defined on first use. */
  place(glyphs: readonly PlacedGlyph[]): Array<{ href: string; x: string; y: string }> {
    return glyphs.map((glyph) => {
      let id = this.ids.get(glyph.key);
      if (!id) {
        id = `${this.prefix}${this.ids.size}`;
        this.ids.set(glyph.key, id);
        this.paths.push(`<path id="${id}" d="${glyph.d}"/>`);
      }
      return { href: `#${id}`, x: coordinate(glyph.x), y: coordinate(glyph.y) };
    });
  }

  /** A text's glyphs as a group in a fill color, after the same glyphs stroked as a halo. */
  text(glyphs: readonly PlacedGlyph[], fill: string, halo?: Halo): string {
    if (!glyphs.length) return "";
    const uses = this.place(glyphs)
      .map((use) => `<use href="${use.href}" x="${use.x}" y="${use.y}"/>`)
      .join("");
    const behind = halo
      ? `<g fill="${halo.color}" stroke="${halo.color}" stroke-width="${coordinate(halo.width)}" stroke-linejoin="round">${uses}</g>`
      : "";
    return `${behind}<g fill="${fill}">${uses}</g>`;
  }

  /** The `<defs>` of every glyph placed so far, or nothing when none was. */
  defs(): string {
    return this.paths.length ? `<defs>${this.paths.join("")}</defs>` : "";
  }
}

/** A drawn picture: the SVG text and its size. */
export interface Picture {
  svg: string;
  /** The picture's size in CSS pixels: the figure, and the legend under it. */
  width: number;
  height: number;
}
