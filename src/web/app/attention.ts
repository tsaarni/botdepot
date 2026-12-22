/** Which other sessions need the user: the counts behind the drawer button's dot and the tab title. */
import type { SessionInfo } from "../../protocol/ws-ui.ts";
import { waitsForUser } from "../../shared/session-status.ts";
import { isSessionUnread, type SeenMap } from "../data/state/seen-sessions.ts";
import type { SessionAttention } from "../features/sessions/session-header.tsx";

/**
 * Sessions other than `activeId` that wait for the user, and those with unread activity, counting
 * failed ones among the unread. `firstWaitingId` is the first waiting one in list order.
 */
export function sessionAttention(
  sessions: readonly SessionInfo[],
  activeId: string | null,
  seenAt: SeenMap,
): SessionAttention {
  let waitingCount = 0;
  let firstWaitingId: string | null = null;
  let errorCount = 0;
  let unreadCount = 0;
  for (const s of sessions) {
    if (s.id === activeId) continue;
    if (waitsForUser(s.status)) {
      waitingCount++;
      firstWaitingId ??= s.id;
    } else if (isSessionUnread(s, activeId, seenAt)) {
      if (s.status === "error") errorCount++;
      unreadCount++;
    }
  }
  return { waitingCount, firstWaitingId, errorCount, unreadCount };
}
