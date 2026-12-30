/** `itemsToShow`, where the timeline shows an item that may be folded away. */
import type { TimelineItem } from "../../protocol/ws-ui.ts";

/**
 * The ids of the items to go to for `itemId`, the best first: itself, then those before it in its
 * turn. Tool calls in a row show under the id of the first, and folded steps under the first step.
 */
export function itemsToShow(items: readonly TimelineItem[], itemId: string): string[] {
  const upTo = items.slice(0, items.findIndex((item) => item.id === itemId) + 1);
  const start = upTo.findLastIndex((item) => item.kind === "user_message");
  return upTo
    .slice(Math.max(start, 0))
    .reverse()
    .map(({ id }) => id);
}
