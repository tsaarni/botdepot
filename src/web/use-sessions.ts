/** WebSocket client hook syncing sessions and live ACP updates with the local server. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ElicitationResponse,
  PermissionScope,
  PromptAttachment,
  PromptReference,
  ServerToUiMessage,
  UiToServerMessage,
} from "../protocol/ws-ui.ts";
import { setLineEditing } from "./editing/line-editor.ts";
import { changedPaths, fileChanges } from "./files/file-changes.ts";
import { applyColorScheme } from "./state/appearance.ts";
import { artifactStore } from "./state/artifact-store.ts";
import {
  appendText,
  applyServerMessage,
  INITIAL_SESSIONS_STATE,
  type SessionsState,
} from "./state/session-state.ts";
import { applyWorkStepsDefault } from "./state/step-folding.ts";

/**
 * Longest a streaming reply's text waits for the next `timeline.block` before it is applied anyway,
 * as after a compile that changed no block or failed. The server compiles every 50 ms.
 */
const REPLY_TEXT_FLUSH_MS = 250;

/** A message about one session, without the `sessionId` that the `active` actions fill in. */
type SessionMessage =
  Extract<UiToServerMessage, { sessionId: string }> extends infer M
    ? M extends UiToServerMessage
      ? Omit<M, "sessionId">
      : never
    : never;

export function useSessions(selectedSessionId: string | null) {
  const [connected, setConnected] = useState(false);
  /** Launches waiting for `session.launched` or `launch.failed`, by request id. */
  const nextRequestId = useRef(0);
  const pendingLaunches = useRef(
    new Map<string, { resolve: (sessionId: string) => void; reject: (err: Error) => void }>(),
  );
  const [state, setState] = useState<SessionsState>(INITIAL_SESSIONS_STATE);
  const effectiveSessionId = selectedSessionId;
  const wsRef = useRef<WebSocket | null>(null);
  const selectedRef = useRef<string | null>(effectiveSessionId);
  selectedRef.current = effectiveSessionId;

  const send = useCallback((msg: UiToServerMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  useEffect(() => {
    let closed = false;
    let reconnectTimer: number | undefined;
    let rafId: number | undefined;
    let replyTimer: number | undefined;
    const pendingDeltas = new Map<string, string>();
    let pendingSessionId: string | null = null;

    /** Forget the text not yet applied, and the frame and timer that would apply it. */
    const dropDeltas = () => {
      if (rafId !== undefined) window.cancelAnimationFrame(rafId);
      rafId = undefined;
      window.clearTimeout(replyTimer);
      replyTimer = undefined;
      pendingDeltas.clear();
    };

    const flushDeltas = () => {
      const targetSession = pendingSessionId;
      const batch = new Map(pendingDeltas);
      dropDeltas();
      if (batch.size === 0 || !targetSession) return;

      setState((prev) => appendText(prev, targetSession, batch));
    };

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/ui`);
      wsRef.current = ws;

      ws.addEventListener("open", () => {
        setConnected(true);
        if (selectedRef.current) {
          ws.send(
            JSON.stringify({
              type: "session.subscribe",
              sessionId: selectedRef.current,
            } satisfies UiToServerMessage),
          );
        }
      });

      ws.addEventListener("message", (ev) => {
        const msg = JSON.parse(String(ev.data)) as ServerToUiMessage;
        const selectedId = selectedRef.current;
        // Effects outside the session state, and the order of pending text against the message.
        switch (msg.type) {
          case "server.info":
            applyColorScheme(msg.ui.colorScheme);
            setLineEditing(msg.ui.lineEditing);
            applyWorkStepsDefault(msg.ui.workSteps);
            break;
          case "session.launched":
            pendingLaunches.current.get(msg.requestId)?.resolve(msg.sessionId);
            pendingLaunches.current.delete(msg.requestId);
            return;
          case "launch.failed":
            pendingLaunches.current.get(msg.requestId)?.reject(new Error(msg.error));
            pendingLaunches.current.delete(msg.requestId);
            return;
          case "session.data":
            if (selectedId !== msg.session.id) break;
            dropDeltas();
            artifactStore.hydrate(
              msg.session.id,
              msg.session.artifacts ?? [],
              msg.session.linkedArtifacts,
            );
            break;
          case "timeline.replaced":
            dropDeltas();
            break;
          case "session.rewound":
          case "timeline.block":
            flushDeltas();
            break;
          case "timeline.upsert":
            flushDeltas();
            if (msg.item.kind === "tool_call") {
              fileChanges.add(msg.sessionId, changedPaths(msg.item.toolCall));
            }
            break;
          case "timeline.delta":
            if (pendingSessionId && pendingSessionId !== msg.sessionId) {
              dropDeltas();
            }
            pendingSessionId = msg.sessionId;
            pendingDeltas.set(msg.itemId, (pendingDeltas.get(msg.itemId) ?? "") + msg.delta);
            // A reply shows its compiled blocks, not its text, so its text waits for the next
            // `timeline.block`; the timer only covers a compile that sends no block. Thoughts are
            // never compiled and show their text, so they update every frame.
            if (msg.kind === "agent_thought") {
              rafId ??= window.requestAnimationFrame(flushDeltas);
            } else {
              replyTimer ??= window.setTimeout(flushDeltas, REPLY_TEXT_FLUSH_MS);
            }
            return;
          case "artifact.upsert":
            artifactStore.upsert(msg.sessionId, msg.artifact);
            return;
        }
        setState((prev) => applyServerMessage(prev, msg, selectedId));
      });

      ws.addEventListener("close", () => {
        setConnected(false);
        for (const pending of pendingLaunches.current.values()) {
          pending.reject(new Error("The connection to the server closed."));
        }
        pendingLaunches.current.clear();
        if (!closed) {
          reconnectTimer = window.setTimeout(connect, 1000);
        }
      });
    };

    connect();
    return () => {
      closed = true;
      dropDeltas();
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, []);

  useEffect(() => {
    if (!effectiveSessionId) artifactStore.clear();
    send({ type: "session.subscribe", sessionId: effectiveSessionId });
  }, [effectiveSessionId, send]);

  const copySession = useCallback(
    (sessionId: string) => send({ type: "session.copy", sessionId }),
    [send],
  );
  const deleteSessions = useCallback(
    (sessionIds: string[]) => send({ type: "sessions.delete", sessionIds }),
    [send],
  );
  const clearEndedSessions = useCallback(() => send({ type: "sessions.clear_ended" }), [send]);
  const terminateSession = useCallback(
    (sessionId: string) => send({ type: "session.terminate", sessionId }),
    [send],
  );
  /** Send a launch request; resolves with the session id from `session.launched`. */
  const requestLaunch = useCallback(
    (
      msg:
        | Omit<Extract<UiToServerMessage, { type: "session.launch" }>, "requestId">
        | Omit<Extract<UiToServerMessage, { type: "session.continue" }>, "requestId">,
    ) => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        return Promise.reject(new Error("Not connected to the server."));
      }
      // `crypto.randomUUID` is missing on an insecure (plain HTTP) origin.
      nextRequestId.current += 1;
      const requestId = `launch-${nextRequestId.current}`;
      const result = new Promise<string>((resolve, reject) => {
        pendingLaunches.current.set(requestId, { resolve, reject });
      });
      ws.send(JSON.stringify({ ...msg, requestId } satisfies UiToServerMessage));
      return result;
    },
    [],
  );
  /** Ask the server to start `agentId` in `cwd`; resolves with the new session's id. */
  const launchSession = useCallback(
    (agentId: string, cwd: string) => requestLaunch({ type: "session.launch", agentId, cwd }),
    [requestLaunch],
  );
  /** Ask the server to launch an ended session's agent again, or a copy's first agent. */
  const continueSession = useCallback(
    (sessionId: string) => requestLaunch({ type: "session.continue", sessionId }),
    [requestLaunch],
  );

  const { server, sessions, session, notFoundId } = state;
  const notFound = Boolean(effectiveSessionId && notFoundId === effectiveSessionId);
  const visibleSession = effectiveSessionId && !notFound ? session : null;

  const activeId = visibleSession?.id;
  /** Actions on the visible session; each does nothing while none is shown. */
  const active = useMemo(() => {
    const sendTo = (msg: SessionMessage) => {
      if (activeId) send({ ...msg, sessionId: activeId } as UiToServerMessage);
    };
    return {
      sendPrompt: (
        text: string,
        steer: boolean,
        attachments?: PromptAttachment[],
        references?: PromptReference[],
      ) =>
        sendTo({
          type: "prompt.send",
          text,
          ...(attachments?.length ? { attachments } : {}),
          ...(references?.length ? { references } : {}),
          ...(steer ? { steer } : {}),
        }),
      editPrompt: (
        itemId: string,
        text: string,
        attachments?: PromptAttachment[],
        references?: PromptReference[],
      ) =>
        sendTo({
          type: "prompt.edit",
          itemId,
          text,
          ...(attachments?.length ? { attachments } : {}),
          ...(references?.length ? { references } : {}),
        }),
      steerQueuedPrompt: (promptId: string) => sendTo({ type: "prompt.steer", promptId }),
      dequeuePrompt: (promptId?: string) =>
        sendTo({ type: "prompt.dequeue", ...(promptId ? { promptId } : {}) }),
      cancelPrompt: () => sendTo({ type: "prompt.cancel" }),
      rewindPrompt: (itemId: string) => sendTo({ type: "prompt.rewind", itemId }),
      /** Delete the earlier conversations `conversationIds`, or all of them when omitted. */
      deleteConversations: (conversationIds?: string[]) =>
        sendTo({ type: "conversations.delete", ...(conversationIds ? { conversationIds } : {}) }),
      resumeConversation: (conversationId: string) =>
        sendTo({ type: "conversation.resume", conversationId }),
      rename: (title: string) => sendTo({ type: "session.rename", title }),
      refreshQuota: () => sendTo({ type: "quota.refresh" }),
      setConfig: (configId: string, value: string) =>
        sendTo({ type: "config.set", configId, value }),
      setConfigDefault: (configId: string, value: string | null) =>
        sendTo({ type: "config.default", configId, value }),
      respondPermission: (requestId: string, optionId: string | null, scope?: PermissionScope) =>
        sendTo({ type: "permission.respond", requestId, optionId, ...(scope ? { scope } : {}) }),
      respondElicitation: (requestId: string, response: ElicitationResponse) =>
        sendTo({ type: "elicitation.respond", requestId, response }),
    };
  }, [activeId, send]);

  return {
    connected,
    connectInfo: server.connectInfo,
    userName: server.userName,
    launchAgents: server.launchAgents,
    launchHostname: server.launchHostname,
    launchEnabled: server.launchEnabled,
    sessions,
    effectiveSessionId,
    session: visibleSession,
    notFound,
    active,
    copySession,
    deleteSessions,
    clearEndedSessions,
    launchSession,
    continueSession,
    terminateSession,
  };
}
