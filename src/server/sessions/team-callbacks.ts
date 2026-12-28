/** `teamCallbacks`, the wiring that lets `Teams` reach the live sessions in them. */
import type { ArtifactEntry } from "../../protocol/ws-ui.ts";
import type { Session } from "./session.ts";
import type { TeamCallbacks } from "./teams.ts";

/**
 * Callbacks for `Teams` that act on the sessions in `sessions`, looked up at call time so a
 * continued session (a new `Session` under the same id) is reached. Calls for a missing session
 * do nothing. `emitArtifact` forwards a session's artifacts to the UI clients of its teammates.
 */
export function teamCallbacks(
  sessions: ReadonlyMap<string, Session>,
  emitArtifact?: (sessionId: string, artifact: ArtifactEntry) => void,
): TeamCallbacks {
  return {
    getSession: (id) => sessions.get(id)?.teamRef(),
    listSessions: () => [...sessions.values()].map((s) => s.teamRef()),
    setTeam: (sessionId, team) => sessions.get(sessionId)?.setTeam(team),
    onTeamChanged: (sessionId) => sessions.get(sessionId)?.emitInfo(),
    onMemberChanged: (sessionId, name, change) =>
      sessions.get(sessionId)?.noteMemberChange(name, change),
    recordSentMessage: (senderSessionId, item) =>
      sessions.get(senderSessionId)?.appendTeamMessage(item),
    deliverNote: (sessionId, item, post) => sessions.get(sessionId)?.receiveNote(item, post),
    wakeAgent: (targetSessionId, from, message) => {
      void sessions.get(targetSessionId)?.receiveAgentPrompt(from, message);
    },
    deliverUserPrompt: (
      targetSessionId,
      fromSession,
      displayText,
      promptText,
      attachments,
      references,
    ) => {
      void sessions
        .get(targetSessionId)
        ?.receiveUserPromptFromSession(
          fromSession,
          displayText,
          promptText,
          attachments,
          references,
        );
    },
    pushNotice: (sessionId, severity, message) =>
      sessions.get(sessionId)?.pushNotice(severity, message),
    ...(emitArtifact ? { emitArtifact } : {}),
  };
}
