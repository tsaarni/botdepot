/**
 * `SessionActions`, a session row's Copy, Continue or Terminate, and Delete actions as an
 * `ActionBar`, the same in the sessions drawer and on the start screen.
 */

import { useState } from "react";
import type { LaunchAgent, SessionInfo } from "../../../protocol/ws-ui.ts";
import { isStopped } from "../../../shared/session-status.ts";
import { ActionBar, type BarAction } from "../../base/controls/action-bar.tsx";
import type { ConfirmRequest } from "../../base/controls/confirm-popover.tsx";
import { matchingAgent } from "../../data/matching-agent.ts";

/** The confirmation for ending the agent `agentLabel` of session `sessionId`, which keeps the session. */
export function terminateRequest(
  sessionId: string,
  agentLabel: string,
  anchor: HTMLElement,
  onConfirm: () => void,
): ConfirmRequest {
  return {
    key: `terminate:${sessionId}`,
    anchor,
    title: `Terminate ${agentLabel}?`,
    body: "Keeps the transcript, so you can continue later.",
    confirmLabel: "Terminate",
    onConfirm,
  };
}

/** The confirmation for deleting the ended session `sessionId`, titled `title`. */
export function deleteRequest(
  sessionId: string,
  title: string,
  anchor: HTMLElement,
  onConfirm: () => void,
): ConfirmRequest {
  return {
    key: `delete:${sessionId}`,
    anchor,
    title: `Delete “${title}”?`,
    body: "Removes its transcript and artifacts. This cannot be undone.",
    confirmLabel: "Delete",
    onConfirm,
  };
}

export interface SessionActionHandlers {
  /** Agents this browser may launch, for continuing an ended session. */
  launchAgents: readonly LaunchAgent[];
  /** Copy a whole session into a new one. */
  onCopy: (id: string) => void;
  /** Restart an ended session's configured agent in its directory. */
  onContinue: (id: string) => Promise<unknown>;
  /** End a live session's agent and keep the session. */
  onTerminate: (id: string) => void;
  onDelete: (id: string) => void;
  /** Shows a confirmation for Terminate and Delete, or a failed Continue; keys end with `:<session id>`. */
  onConfirm: (request: ConfirmRequest) => void;
}

/**
 * The actions for `session` in `budget` slots: Copy · Continue or Terminate · Delete, in that
 * order. Continue or Terminate stays visible first, then Copy, then Delete. A live session has no
 * Delete, and Continue is disabled with no matching launch agent. A failed Continue shows its
 * error in the confirmation pane, with Try again.
 */
export function SessionActions({
  session: s,
  budget,
  launchAgents,
  onCopy,
  onContinue,
  onTerminate,
  onDelete,
  onConfirm,
}: SessionActionHandlers & { session: SessionInfo; budget: number }) {
  const [starting, setStarting] = useState(false);
  const live = !isStopped(s.status);
  const agent = live ? undefined : matchingAgent(launchAgents, s);

  const copy: BarAction | null =
    s.features?.canFork && !s.awaitingAgent
      ? {
          id: "session-copy-button",
          icon: "branch",
          label: `Copy session ${s.title}`,
          menuLabel: "Copy session",
          priority: 1,
          onRun: () => onCopy(s.id),
        }
      : null;

  const lifecycle: BarAction = live
    ? {
        id: "session-terminate-button",
        icon: "terminate",
        label: `Terminate agent of ${s.title}`,
        menuLabel: "Terminate agent…",
        priority: 0,
        onRun: (anchor) =>
          onConfirm(
            terminateRequest(s.id, s.agentName ?? s.command, anchor, () => onTerminate(s.id)),
          ),
      }
    : agent
      ? {
          id: "session-launch-button",
          icon: "launch",
          label: s.awaitingAgent
            ? `Start ${agent.name} for ${s.title}`
            : `Continue ${s.title} with ${agent.name}`,
          menuLabel: s.awaitingAgent ? `Start ${agent.name}` : `Continue with ${agent.name}`,
          priority: 0,
          disabled: starting,
          onRun: function launch(anchor) {
            setStarting(true);
            onContinue(s.id)
              .catch((err: unknown) => {
                // The drawer may have closed while the agent started.
                if (!anchor.isConnected) return;
                onConfirm({
                  key: `continue:${s.id}`,
                  anchor,
                  title: `Could not start ${agent.name}`,
                  body: err instanceof Error ? err.message : String(err),
                  confirmLabel: "Try again",
                  confirmVariant: "primary",
                  onConfirm: () => launch(anchor),
                });
              })
              .finally(() => setStarting(false));
          },
        }
      : {
          id: "session-launch-button",
          icon: "launch",
          label: "Attach from terminal to continue",
          menuLabel: "Attach from terminal to continue",
          priority: 0,
          disabled: true,
          onRun: () => {},
        };

  const remove: BarAction | null = live
    ? null
    : {
        id: "session-delete",
        icon: "trash",
        label: `Delete session ${s.title}`,
        menuLabel: "Delete session…",
        priority: 2,
        tone: "danger",
        onRun: (anchor) => onConfirm(deleteRequest(s.id, s.title, anchor, () => onDelete(s.id))),
      };

  return <ActionBar actions={[copy, lifecycle, remove]} budget={budget} label={s.title} />;
}
