/** `turnStops`, the turns of a timeline in short: one stop per turn with its label and mark. */
import type { TimelineItem, TurnMark, TurnStop } from "../protocol/ws-ui.ts";
import { hasTeamMessage, type Turn } from "./turns.ts";

function markOf(turn: Turn): TurnMark | undefined {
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

/** Whether the turn shows a message between session `sessionId` and another one. */
function isTeamTurn(turn: Turn, sessionId: string): boolean {
  const items = [turn.userMessage, turn.incoming, ...turn.steps, turn.finalMessage];
  return hasTeamMessage(
    items.filter((item) => item !== undefined),
    sessionId,
  );
}

/** One stop per turn of session `sessionId`, labelled by its prompt. */
export function turnStops(turns: readonly Turn[], sessionId: string): TurnStop[] {
  return turns.map((turn, index) => {
    const opener = turn.userMessage ?? turn.incoming;
    const text = opener?.text.trim().split("\n")[0];
    const timestamp = opener?.timestamp ?? (turn.background ? turn.stats.startTs : undefined);
    const mark = markOf(turn);
    return {
      turnId: turn.id,
      label:
        text ||
        (turn.background
          ? "Background activity"
          : index === 0 && !opener
            ? "Session start"
            : "Agent message"),
      ...(timestamp !== undefined ? { timestamp } : {}),
      ...(mark ? { mark } : {}),
      ...(turn.userMessage && text ? { isPrompt: true as const } : {}),
      ...(isTeamTurn(turn, sessionId) ? { isTeam: true as const } : {}),
    };
  });
}
