/** `timelineWindow`, the part of a timeline that a browser gets at once: whole turns, the newest first. */
import type { TimelineItem, TimelineWindow } from "../../protocol/ws-ui.ts";
import { turnStops } from "../../shared/turn-stops.ts";
import { findItem, groupTimelineIntoTurns, startsCleanTurn } from "../../shared/turns.ts";

/** About how many items a window holds; the turn that this falls in comes whole. */
const WINDOW_ITEMS = 250;

/** Which part of a timeline to take. */
export interface TimelineRange {
  /** Ends before this item; without it, at the end of the timeline. */
  before?: string;
  /** Reaches back at least to the oldest of these turns and items that are there. */
  until?: readonly string[];
}

/** Where `range` starts and ends in `items`; both are 0 when the item it ends before is gone. */
function bounds(
  items: readonly TimelineItem[],
  sessionId: string,
  { before, until = [] }: TimelineRange,
): [start: number, end: number] {
  // A rewind or `/clear` may have dropped the item; the browser then wants nothing before it.
  const end = before === undefined ? items.length : Math.max(0, findItem(items, before));
  const wanted = until
    .map((id) => findItem(items, id))
    .filter((index) => index >= 0 && index < end);
  // A jump to something that is not before the item needs no more turns.
  if (before !== undefined && until.length > 0 && wanted.length === 0) return [end, end];
  let start = Math.max(0, Math.min(end - WINDOW_ITEMS, ...wanted));
  while (start > 0 && !startsCleanTurn(items[start], sessionId)) start -= 1;
  return [start, end];
}

/** The items of session `sessionId` in `range`. */
export function itemsInRange(
  items: readonly TimelineItem[],
  sessionId: string,
  range: TimelineRange = {},
): TimelineItem[] {
  return items.slice(...bounds(items, sessionId, range));
}

/** The items of session `sessionId` in `range`, and in short the turns before them. */
export function timelineWindow(
  items: readonly TimelineItem[],
  sessionId: string,
  range: TimelineRange = {},
): TimelineWindow {
  const [start, end] = bounds(items, sessionId, range);
  const turns = groupTimelineIntoTurns(items.slice(0, start), false, sessionId);
  return { items: items.slice(start, end), unloadedTurns: turnStops(turns, sessionId) };
}
