/** The stage of an animation, in units: how large it is, and how much of it the figure shows. */

/** The sides of a stage without a diagram, and the room a diagram gets above and below. */
const stage = { width: 640, height: 320, room: 36 };
/** Between what is on the stage and the edge of the figure. */
const margin = 16;
const minHeight = 80;
/** The most that a figure shows. */
export const maxStageHeight = 2000;

/** The stage around `drawing`, which is in its middle. Places on it count from its top left. */
export function stageSize(drawing?: { width: number; height: number }): {
  width: number;
  height: number;
} {
  return {
    width: Math.ceil(Math.max(stage.width, drawing?.width ?? 0)),
    height: Math.ceil(drawing ? drawing.height + 2 * stage.room : stage.height),
  };
}

/**
 * What the figure shows from top to bottom: `drawing`, and everything between `top` and `bottom`,
 * which are infinite when a script adds nothing.
 */
export function shownPart(
  drawing: { height: number } | undefined,
  { top, bottom }: { top: number; bottom: number },
): { top: number; height: number } {
  const y1 = Math.min(top - margin, drawing ? stage.room : Infinity);
  const y2 = Math.max(bottom + margin, drawing ? stage.room + drawing.height : -Infinity);
  if (y1 > y2) return { top: 0, height: stage.height };
  const height = Math.max(minHeight, Math.ceil(y2 - y1));
  return { top: Math.floor((y1 + y2 - height) / 2), height };
}
