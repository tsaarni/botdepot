/** The size of the stage that an animation plays on, in units. */

/**
 * The sides of a stage without a diagram; the room a diagram gets above and below, for what a
 * script draws outside it; and the bounds of the height.
 */
const stage = { width: 640, height: 320, room: 36, minHeight: 80, maxHeight: 900 };

/** The stage around `drawing`, with the height `asked` for unless that would cut the drawing. */
export function stageSize(
  drawing: { width: number; height: number } | undefined,
  asked?: number,
): { width: number; height: number } {
  const own = drawing ? drawing.height + 2 * stage.room : stage.height;
  const height = Math.max(asked && asked > 0 ? asked : own, drawing?.height ?? 0, stage.minHeight);
  return {
    width: Math.ceil(Math.max(stage.width, drawing?.width ?? 0)),
    height: Math.ceil(Math.min(stage.maxHeight, height)),
  };
}
