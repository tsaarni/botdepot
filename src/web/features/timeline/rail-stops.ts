/** Pure model of the turn rail: one stop per turn with its label and mark, and the rail's geometry. */
import type { TimelineItem } from "../../../protocol/ws-ui.ts";
import type { Turn } from "../../../shared/turns.ts";

/** What a stop's dot shows besides an ordinary turn, in order of priority. */
export type RailMark = "running" | "error" | "edit";

export interface RailStop {
  turnId: string;
  /** The first line of the user's prompt, or a fallback for a turn without one. */
  label: string;
  timestamp?: number;
  mark?: RailMark;
}

/** The largest gap between two stops, in px; fewer turns do not spread over the whole rail. */
export const RAIL_GAP_PX = 22;
/** The tallest the rail grows, in px; more turns pack closer together. */
export const RAIL_MAX_HEIGHT_PX = 480;

function markOf(turn: Turn): RailMark | undefined {
  if (turn.isActive) return "running";
  const isError = (item: TimelineItem) => item.kind === "notice" && item.severity === "error";
  if (turn.stats.failedToolCount > 0 || turn.notices.some(isError) || turn.steps.some(isError)) {
    return "error";
  }
  const edits = turn.steps.some(
    (step) =>
      step.kind === "tool_call" &&
      (step.toolCall.kind === "edit" || step.toolCall.content?.some((c) => c.type === "diff")),
  );
  return edits ? "edit" : undefined;
}

/** One stop per turn, labelled by its prompt. */
export function railStops(turns: Turn[]): RailStop[] {
  return turns.map((turn, index) => {
    const opener = turn.userMessage ?? turn.incoming;
    const prompt = opener?.text.trim().split("\n")[0];
    return {
      turnId: turn.id,
      label:
        prompt ||
        (turn.background ? "Background activity" : index === 0 ? "Session start" : "Agent message"),
      timestamp: opener?.timestamp ?? (turn.background ? turn.stats.startTs : undefined),
      mark: markOf(turn),
    };
  });
}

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
