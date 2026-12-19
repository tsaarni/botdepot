/** A placed line of text, as the picture writer draws it. */

import type { TextLine } from "../drawing.ts";

/** Where a line of text is anchored: at its start, or at its middle. */
export type Align = "start" | "middle";

/**
 * A placed line of text, with its false flags and its default alignment left out. A tab becomes
 * one space, as font measurement counts it, so text drawn with its spaces kept matches the layout.
 */
export function textLine(
  text: string,
  x: number,
  y: number,
  font: { size: number; weight: number; mono: boolean },
  muted: boolean,
  align: Align,
): TextLine {
  return {
    text: text.replace(/\t/g, " "),
    x,
    y,
    size: font.size,
    weight: font.weight,
    ...(font.mono ? { mono: true } : {}),
    ...(muted ? { muted: true } : {}),
    ...(align === "start" ? { align } : {}),
  };
}
