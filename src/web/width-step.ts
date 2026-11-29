/** Width steps that wide chat blocks snap to, so their right edges fall on a few shared lines. */

/**
 * The text column, the middle step, and the frame, in px. They match `sizes.textWidth`,
 * `sizes.stepWidth`, and `sizes.frameWidth` in the theme.
 */
export const widthSteps = [600, 760, 960] as const;

/** The smallest step that holds a block of the given natural width; the frame when none does. */
export function widthStep(naturalWidth: number): number {
  return widthSteps.find((step) => step >= naturalWidth) ?? widthSteps[widthSteps.length - 1];
}
