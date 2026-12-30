/** Pure geometry of the turn rail: where its stops are, and which one is next. */
/** The largest gap between two stops, in px; fewer turns do not spread over the whole rail. */
export const RAIL_GAP_PX = 22;
/** The tallest the rail grows, in px; more turns pack closer together. */
export const RAIL_MAX_HEIGHT_PX = 480;

/** The gap between stops: `RAIL_GAP_PX`, or less so that `count` stops fit `RAIL_MAX_HEIGHT_PX`. */
export function railGap(count: number): number {
  return count > 1 ? Math.min(RAIL_GAP_PX, RAIL_MAX_HEIGHT_PX / (count - 1)) : 0;
}

/** The stop nearest to `offset` px from the first stop. */
export function stopIndexAt(offset: number, gap: number, count: number): number {
  if (count === 0 || gap === 0) return 0;
  return Math.min(Math.max(Math.round(offset / gap), 0), count - 1);
}

/**
 * The stop to go to from the first visible turn. Going up from a turn whose start is above the
 * viewport returns to that turn's start before moving to the one before it.
 */
export function adjacentStop(
  firstVisible: number,
  startIsAbove: boolean,
  direction: "previous" | "next",
  count: number,
): number {
  const next =
    direction === "next" ? firstVisible + 1 : startIsAbove ? firstVisible : firstVisible - 1;
  return Math.min(Math.max(next, 0), Math.max(count - 1, 0));
}
