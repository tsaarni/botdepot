/** The stage of an animation, in units: how large it is, and how much of it the figure shows. */
import type { Bounds } from "./curve.ts";

/** The least that a figure shows, and the stage without a diagram. */
const stage = { width: 640, height: 320, minHeight: 80 };
/** What a diagram has above and below it on the stage. */
const room = 36;
/** Between what is on the stage and the edge of the figure. */
const margin = 16;
/** The most that a figure shows. */
export const maxStageHeight = 2000;

/** The stage around `drawing`, which is in its middle. Places on it count from its top left. */
export function stageSize(drawing?: { width: number; height: number }): {
  width: number;
  height: number;
} {
  return {
    width: Math.ceil(Math.max(stage.width, drawing?.width ?? 0)),
    height: Math.ceil(drawing ? drawing.height + 2 * room : stage.height),
  };
}

/**
 * What the figure shows: `drawing`, and everything within `content`, which is infinite when a
 * script adds nothing. What is small is in the middle.
 */
export function shownPart(
  drawing: { width: number; height: number } | undefined,
  content: Bounds,
): { left: number; top: number; width: number; height: number } {
  const size = stageSize(drawing);
  const x = drawing && (size.width - drawing.width) / 2;
  const x1 = Math.min(content.x1 - margin, x ?? Infinity);
  const x2 = Math.max(content.x2 + margin, drawing ? (x ?? 0) + drawing.width : -Infinity);
  const y1 = Math.min(content.y1 - margin, drawing ? room : Infinity);
  const y2 = Math.max(content.y2 + margin, drawing ? room + drawing.height : -Infinity);
  if (x1 > x2 || y1 > y2) return { left: 0, top: 0, ...size };
  const width = Math.max(stage.width, Math.ceil(x2 - x1));
  const height = Math.max(stage.minHeight, Math.ceil(y2 - y1));
  return {
    left: Math.floor((x1 + x2 - width) / 2),
    top: Math.floor((y1 + y2 - height) / 2),
    width,
    height,
  };
}
