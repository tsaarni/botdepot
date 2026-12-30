/**
 * The sessions store: one WebSocket to the server, the session state it keeps current, hooks that
 * read slices of it, and the actions the UI sends. Nothing connects until `connectSessions`.
 */
import { useSyncExternalStore } from "react";
import type {
  ElicitationResponse,
  PermissionScope,
  PromptAttachment,
  PromptReference,
  ServerToUiMessage,
  SessionData,
  SessionInfo,
  UiToServerMessage,
} from "../../../protocol/ws-ui.ts";
import { isStopped } from "../../../shared/session-status.ts";
import { findItem } from "../../../shared/turns.ts";
import { setLineEditing } from "../../base/editing/line-editor.ts";
import { changedPaths, fileChanges } from "../files/file-changes.ts";
import { applyColorScheme } from "./appearance.ts";
import { artifactStore } from "./artifact-store.ts";
import { composerDrafts } from "./composer-drafts.ts";
import { pageTexts } from "./page-texts.ts";
import {
  appendText,
  applyServerMessage,
  INITIAL_SESSIONS_STATE,
  type ServerState,
  type SessionsState,
} from "./session-state.ts";
import { forgetSessionViews, sessionView } from "./session-views.ts";
import { applyWorkStepsDefault } from "./step-folding.ts";

/**
 * Longest a streaming reply's text waits for the next `timeline.block` before it is applied anyway,
 * as after a compile that changed no block or failed. The server compiles every 50 ms.
 */
const REPLY_TEXT_FLUSH_MS = 250;

let state: SessionsState = INITIAL_SESSIONS_STATE;
let connected = false;
/** The session the URL selects; the server sends its timeline. */
let selectedId: string | null = null;
let socket: WebSocket | null = null;
/** Called when the user deletes the selected session, so the app can leave it. */
let onSelectedRemoved: (() => void) | undefined;
/** Launches waiting for `session.launched` or `launch.failed`, by request id. */
const pendingLaunches = new Map<
  string,
  { resolve: (sessionId: string) => void; reject: (err: Error) => void }
>();
let nextRequestId = 0;
/** The last `loadTimeline`, which the next one waits for. */
let timelineLoad: Promise<void> = Promise.resolve();
/** The `timeline.load` the server has yet to answer, and what ends the wait for it. */
let pendingTimelineLoad: { before: string; end: () => void } | undefined;

function endTimelineLoad() {
  pendingTimelineLoad?.end();
  pendingTimelineLoad = undefined;
}

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit() {
  for (const listener of listeners) listener();
}

function setState(next: SessionsState) {
  if (next === state) return;
  state = next;
  emit();
}

function send(msg: UiToServerMessage) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
}

/** Every session, most recently updated first. Changes only when the list does. */
export function useSessionList(): SessionInfo[] {
  return useSyncExternalStore(subscribe, () => state.sessions);
}

/** The session list right now, for code outside rendering. */
export function getSessionList(): SessionInfo[] {
  return state.sessions;
}

export function useServerState(): ServerState {
  return useSyncExternalStore(subscribe, () => state.server);
}

/** Whether the WebSocket to the server is open. */
export function useConnected(): boolean {
  return useSyncExternalStore(subscribe, () => connected);
}

/**
 * The session `selected` with its timeline, or null while it loads or when the server does not
 * know it, which `notFound` tells.
 */
export function useOpenSession(selected: string | null): {
  session: SessionData | null;
  notFound: boolean;
} {
  const session = useSyncExternalStore(subscribe, () => state.session);
  const notFoundId = useSyncExternalStore(subscribe, () => state.notFoundId);
  const notFound = Boolean(selected && notFoundId === selected);
  return { session: selected && !notFound ? session : null, notFound };
}

/** Ask the server for the newest turns of `id`'s timeline, or for none on the start screen. */
export function selectSession(id: string | null) {
  selectedId = id;
  if (!id) artifactStore.clear();
  endTimelineLoad();
  follow(id);
}

/** Subscribe to `id`, back to what the page needs: what it has loaded, where the reader was, and the prompt being edited. */
function follow(id: string | null) {
  const until = id
    ? [
        state.session?.id === id ? state.session.items[0]?.id : undefined,
        sessionView(id).scroll?.turnId,
        composerDrafts.load(id).editing?.itemId,
      ].filter((one) => one !== undefined)
    : [];
  send({ type: "session.subscribe", sessionId: id, ...(until.length > 0 ? { until } : {}) });
}

/**
 * Load earlier turns of the open session: back to the turn or item `until`, else some more of
 * them. Resolves when the store has them, or when there is nothing to load or no connection.
 */
export function loadTimeline(until?: string): Promise<void> {
  const sessionId = selectedId;
  timelineLoad = timelineLoad.then(() => {
    const { session } = state;
    if (!session || session.id !== sessionId || selectedId !== sessionId) return;
    const before = session.items[0]?.id;
    if (!before || session.unloadedTurns.length === 0) return;
    if (until && findItem(session.items, until) >= 0) return;
    if (socket?.readyState !== WebSocket.OPEN) return;
    return new Promise<void>((end) => {
      pendingTimelineLoad = { before, end };
      send({ type: "timeline.load", sessionId, before, ...(until ? { until } : {}) });
    });
  });
  return timelineLoad;
}

/**
 * Open the WebSocket and keep it open, reconnecting after a second when it drops. Returns the
 * function that closes it for good. `onRemoved` runs when the user deletes the selected session.
 */
export function connectSessions({ onRemoved }: { onRemoved: () => void }): () => void {
  onSelectedRemoved = onRemoved;
  let closed = false;
  let reconnectTimer: number | undefined;
  let rafId: number | undefined;
  let replyTimer: number | undefined;
  const pendingText = new Map<string, string>();
  let pendingSessionId: string | null = null;

  /** Forget the text not yet applied, and the frame and timer that would apply it. */
  const dropText = () => {
    if (rafId !== undefined) window.cancelAnimationFrame(rafId);
    rafId = undefined;
    window.clearTimeout(replyTimer);
    replyTimer = undefined;
    pendingText.clear();
  };

  const flushText = () => {
    const sessionId = pendingSessionId;
    const texts = new Map(pendingText);
    dropText();
    if (sessionId) setState(appendText(state, sessionId, texts));
  };

  /** Effects outside the session state, and the order of pending text against the message. */
  const receive = (msg: ServerToUiMessage) => {
    switch (msg.type) {
      case "server.info":
        applyColorScheme(msg.ui.colorScheme);
        setLineEditing(msg.ui.lineEditing);
        applyWorkStepsDefault(msg.ui.workSteps);
        break;
      case "session.list":
        // Only what was deleted: a session can also be missing because its log could not be read.
        if (msg.deleted) forgetSessions(msg.deleted);
        break;
      case "session.launched":
        pendingLaunches.get(msg.requestId)?.resolve(msg.sessionId);
        pendingLaunches.delete(msg.requestId);
        return;
      case "launch.failed":
        pendingLaunches.get(msg.requestId)?.reject(new Error(msg.error));
        pendingLaunches.delete(msg.requestId);
        return;
      case "session.data":
        if (selectedId !== msg.session.id) return;
        dropText();
        artifactStore.hydrate(
          msg.session.id,
          msg.session.artifacts ?? [],
          msg.session.linkedArtifacts,
        );
        break;
      case "timeline.replaced":
        dropText();
        break;
      case "session.rewound":
      case "timeline.block":
        flushText();
        break;
      case "timeline.add":
      case "timeline.update":
        flushText();
        if (msg.item.kind === "tool_call") {
          fileChanges.add(msg.sessionId, changedPaths(msg.item.toolCall));
        }
        break;
      case "timeline.delta":
        if (pendingSessionId && pendingSessionId !== msg.sessionId) dropText();
        pendingSessionId = msg.sessionId;
        pendingText.set(msg.itemId, (pendingText.get(msg.itemId) ?? "") + msg.delta);
        // A reply shows its compiled blocks, not its text, so its text waits for the next
        // `timeline.block`; the timer only covers a compile that sends no block. Thoughts are
        // never compiled and show their text, so they update every frame.
        if (msg.kind === "agent_thought") {
          rafId ??= window.requestAnimationFrame(flushText);
        } else {
          replyTimer ??= window.setTimeout(flushText, REPLY_TEXT_FLUSH_MS);
        }
        return;
      case "artifact.upsert":
        artifactStore.upsert(msg.sessionId, msg.artifact);
        return;
    }
    setState(applyServerMessage(state, msg, selectedId));
    // An answer to a load before this one, from before the user switched sessions, ends nothing.
    const answered =
      msg.type === "timeline.earlier" &&
      msg.sessionId === selectedId &&
      msg.before === pendingTimelineLoad?.before;
    if (answered || !state.session) endTimelineLoad();
    if (msg.type === "session.rewound" && msg.sessionId === selectedId) {
      // The rewind went back to before the turns that are loaded.
      const { session } = state;
      if (session?.items.length === 0 && session.unloadedTurns.length > 0) follow(selectedId);
    }
  };

  const setConnected = (next: boolean) => {
    if (connected === next) return;
    connected = next;
    emit();
  };

  const connect = () => {
    if (closed) return;
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/ui`);
    socket = ws;
    // A socket this call closed, or one a later `connectSessions` replaced, still fires its events
    // after the new one opens; only the current socket may change the store.
    const current = () => !closed && socket === ws;
    ws.addEventListener("open", () => {
      if (!current()) return;
      setConnected(true);
      if (selectedId) follow(selectedId);
    });
    ws.addEventListener("message", (ev) => {
      if (current()) receive(JSON.parse(String(ev.data)));
    });
    ws.addEventListener("close", () => {
      if (!current()) return;
      socket = null;
      lost();
      reconnectTimer = window.setTimeout(connect, 1000);
    });
  };

  /** Mark the connection down, and end the loads and launches that wait on it. */
  const lost = () => {
    setConnected(false);
    endTimelineLoad();
    for (const pending of pendingLaunches.values()) {
      pending.reject(new Error("The connection to the server closed."));
    }
    pendingLaunches.clear();
  };

  connect();
  return () => {
    closed = true;
    dropText();
    window.clearTimeout(reconnectTimer);
    socket?.close();
    socket = null;
    lost();
    if (onSelectedRemoved === onRemoved) onSelectedRemoved = undefined;
  };
}

/** Forget what this browser keeps for sessions deleted here or in another browser. */
function forgetSessions(ids: readonly string[]) {
  composerDrafts.deleteMany(ids);
  pageTexts.deleteSessions(ids);
  forgetSessionViews(ids);
}

/** Leave the selected session if it is among those the user deletes. */
function leaveSessions(ids: readonly string[]) {
  if (selectedId && ids.includes(selectedId)) onSelectedRemoved?.();
}

export function deleteSessions(ids: string[]) {
  send({ type: "sessions.delete", sessionIds: ids });
  leaveSessions(ids);
}

/** Delete every ended or failed session. */
export function clearEndedSessions() {
  const ids = state.sessions.filter((s) => isStopped(s.status)).map((s) => s.id);
  send({ type: "sessions.clear_ended" });
  leaveSessions(ids);
}

/** Copy a whole session into a new one, named "*title* (copy)". */
export function copySession(sessionId: string) {
  send({ type: "session.copy", sessionId });
}

/** End a live session's agent and keep the session. */
export function terminateSession(sessionId: string) {
  send({ type: "session.terminate", sessionId });
}

/** Send a launch request; resolves with the session id from `session.launched`. */
function requestLaunch(
  msg:
    | Omit<Extract<UiToServerMessage, { type: "session.launch" }>, "requestId">
    | Omit<Extract<UiToServerMessage, { type: "session.continue" }>, "requestId">,
): Promise<string> {
  const ws = socket;
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    return Promise.reject(new Error("Not connected to the server."));
  }
  // `crypto.randomUUID` is missing on an insecure (plain HTTP) origin.
  nextRequestId += 1;
  const requestId = `launch-${nextRequestId}`;
  const result = new Promise<string>((resolve, reject) => {
    pendingLaunches.set(requestId, { resolve, reject });
  });
  ws.send(JSON.stringify({ ...msg, requestId } satisfies UiToServerMessage));
  return result;
}

/** Ask the server to start `agentId` in `cwd`; resolves with the new session's id. */
export function launchSession(agentId: string, cwd: string): Promise<string> {
  return requestLaunch({ type: "session.launch", agentId, cwd });
}

/** Like `launchSession`, and the new session joins the team of session `teamWith`. */
export function launchTeammate(agentId: string, cwd: string, teamWith: string): Promise<string> {
  return requestLaunch({ type: "session.launch", agentId, cwd, teamWith });
}

/** Ask the server to launch an ended session's agent again, or a copy's first agent. */
export function continueSession(sessionId: string): Promise<string> {
  return requestLaunch({ type: "session.continue", sessionId });
}

/** A message about one session, without the `sessionId` that `openSessionActions` fills in. */
type SessionMessage =
  Extract<UiToServerMessage, { sessionId: string }> extends infer M
    ? M extends UiToServerMessage
      ? Omit<M, "sessionId">
      : never
    : never;

/** Send `msg` about the open session; nothing while none is open. */
function sendToOpen(msg: SessionMessage) {
  const sessionId = selectedId && state.session?.id === selectedId ? selectedId : undefined;
  if (sessionId) send({ ...msg, sessionId } as UiToServerMessage);
}

/** Actions on the open session; each does nothing while none is open. */
export const openSessionActions = {
  sendPrompt: (
    text: string,
    steer: boolean,
    attachments?: PromptAttachment[],
    references?: PromptReference[],
  ) =>
    sendToOpen({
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
    sendToOpen({
      type: "prompt.edit",
      itemId,
      text,
      ...(attachments?.length ? { attachments } : {}),
      ...(references?.length ? { references } : {}),
    }),
  steerQueuedPrompt: (promptId: string) => sendToOpen({ type: "prompt.steer", promptId }),
  dequeuePrompt: (promptId?: string) =>
    sendToOpen({ type: "prompt.dequeue", ...(promptId ? { promptId } : {}) }),
  cancelPrompt: () => sendToOpen({ type: "prompt.cancel" }),
  rewindPrompt: (itemId: string) => sendToOpen({ type: "prompt.rewind", itemId }),
  /** Delete the earlier conversations `conversationIds`, or all of them when omitted. */
  deleteConversations: (conversationIds?: string[]) =>
    sendToOpen({ type: "conversations.delete", ...(conversationIds ? { conversationIds } : {}) }),
  resumeConversation: (conversationId: string) =>
    sendToOpen({ type: "conversation.resume", conversationId }),
  rename: (title: string) => sendToOpen({ type: "session.rename", title }),
  /** Put session `memberId` in one team with the open session. */
  addToTeam: (memberId: string) => sendToOpen({ type: "team.add", memberId }),
  /** Take session `memberId`, or the open one itself, out of the team. */
  removeFromTeam: (memberId: string) => sendToOpen({ type: "team.remove", memberId }),
  refreshQuota: () => sendToOpen({ type: "quota.refresh" }),
  setConfig: (configId: string, value: string) =>
    sendToOpen({ type: "config.set", configId, value }),
  setConfigDefault: (configId: string, value: string | null) =>
    sendToOpen({ type: "config.default", configId, value }),
  respondPermission: (requestId: string, optionId: string | null, scope?: PermissionScope) =>
    sendToOpen({ type: "permission.respond", requestId, optionId, ...(scope ? { scope } : {}) }),
  respondElicitation: (requestId: string, response: ElicitationResponse) =>
    sendToOpen({ type: "elicitation.respond", requestId, response }),
};
