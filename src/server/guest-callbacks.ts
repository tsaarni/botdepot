/** `sessionGuestCallbacks`, the wiring that lets `Guests` reach the live sessions it links. */
import type { ArtifactEntry } from "../protocol/ws-ui.ts";
import type { GuestHostCallbacks } from "./guests.ts";
import type { Session } from "./session.ts";

/**
 * Callbacks for `Guests` that act on the sessions in `sessions`, looked up at call time so a
 * continued session (a new `Session` under the same id) is reached. Calls for a missing session
 * do nothing. `emitArtifact` forwards a guest's artifacts to the UI clients of its hosts.
 */
export function sessionGuestCallbacks(
  sessions: ReadonlyMap<string, Session>,
  emitArtifact?: (sessionId: string, artifact: ArtifactEntry) => void,
): GuestHostCallbacks {
  return {
    getSession: (id) => sessions.get(id)?.guestRef(),
    listSessions: () => [...sessions.values()].map((s) => s.guestRef()),
    appendLog: (sessionId, record) => sessions.get(sessionId)?.appendExternalLog(record),
    onLinksChanged: (sessionId) => sessions.get(sessionId)?.notifyInfoChanged(),
    onMemberChanged: (sessionId, name, change) =>
      sessions.get(sessionId)?.noteMemberChange(name, change),
    recordSentMessage: (senderSessionId, item) =>
      sessions.get(senderSessionId)?.recordSentMessage(item),
    deliverGuestMessage: (hostSessionId, item) =>
      sessions.get(hostSessionId)?.receiveGuestMessage(item),
    deliverGuestNote: (hostSessionId, item, context) =>
      sessions.get(hostSessionId)?.receiveGuestNote(item, context),
    wakeAgent: (targetSessionId, from, message, recordInTimeline) => {
      void sessions.get(targetSessionId)?.receiveAgentPrompt(from, message, recordInTimeline);
    },
    dispatchUserPromptToGuest: (
      guestSessionId,
      fromSession,
      displayText,
      promptText,
      attachments,
      references,
    ) => {
      void sessions
        .get(guestSessionId)
        ?.receiveUserPromptFromSession(
          fromSession,
          displayText,
          promptText,
          attachments,
          references,
        );
    },
    pushNotice: (sessionId, severity, message) =>
      sessions.get(sessionId)?.pushExternalNotice(severity, message),
    ...(emitArtifact ? { emitArtifact } : {}),
  };
}
