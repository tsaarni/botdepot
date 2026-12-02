/** Width steps that boxed chat blocks snap to, so their right edges fall on a few shared lines. */

/**
 * The width of a block whose left edge sits `indent` px right of the frame's left edge, so that
 * its right edge lands on the smallest of `steps` (ascending, in px from the frame's left edge)
 * that holds its natural width; the last step when none does.
 */
export function widthStep(naturalWidth: number, steps: readonly number[], indent = 0): number {
  const right = steps.find((step) => step >= naturalWidth + indent) ?? steps[steps.length - 1];
  return right - indent;
}
