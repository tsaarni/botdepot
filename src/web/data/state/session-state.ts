/**
 * The sessions the UI shows, as a pure function of the server's messages: the session list, the
 * open session with its timeline, and what the server allows. Side effects of a message, such as
 * artifacts, preferences, and launch replies, stay with the caller.
 */
import type {
  ConnectInfo,
  LaunchAgent,
  ServerToUiMessage,
  SessionData,
  SessionInfo,
  TimelineItem,
} from "../../../protocol/ws-ui.ts";

/** What `server.info` tells about the server and the user. */
export interface ServerState {
  connectInfo?: ConnectInfo;
  userName: string;
  launchAgents: LaunchAgent[];
  launchHostname?: string;
  /** The server lets the web UI start agents (`launch.enabled`); `undefined` until `server.info`. */
  launchEnabled?: boolean;
}

export interface SessionsState {
  server: ServerState;
  /** Every session, most recently updated first. */
  sessions: SessionInfo[];
  /** The open session with its timeline, once `session.data` arrives for it. */
  session: SessionData | null;
  /** The selected session id the server does not know. */
  notFoundId: string | null;
}

export const INITIAL_SESSIONS_STATE: SessionsState = {
  server: { userName: "you", launchAgents: [] },
  sessions: [],
  session: null,
  notFoundId: null,
};

/**
 * `state` after `msg`, while `selectedId` is the session the URL selects. Returns `state` itself
 * when the message changes nothing, as for another session's timeline.
 */
export function applyServerMessage(
  state: SessionsState,
  msg: ServerToUiMessage,
  selectedId: string | null,
): SessionsState {
  switch (msg.type) {
    case "server.info":
      return {
        ...state,
        server: {
          connectInfo: msg.connectInfo,
          userName: msg.userName,
          launchAgents: msg.launch?.agents ?? [],
          launchHostname: msg.launch?.hostname,
          launchEnabled: Boolean(msg.launch),
        },
      };
    case "session.list": {
      const known = (id: string) => msg.sessions.some((s) => s.id === id);
      return {
        ...state,
        sessions: msg.sessions,
        session: state.session && !known(state.session.id) ? null : state.session,
        notFoundId: selectedId && !known(selectedId) ? selectedId : state.notFoundId,
      };
    }
    case "session.info": {
      const rest = state.sessions.filter((s) => s.id !== msg.session.id);
      const sessions = [msg.session, ...rest].sort((a, b) => b.updatedAt - a.updatedAt);
      const session =
        state.session?.id === msg.session.id
          ? { ...state.session, ...msg.session, team: msg.session.team }
          : state.session;
      return { ...state, sessions, session };
    }
    case "session.data":
      if (selectedId !== msg.session.id) return state;
      return { ...state, session: msg.session, notFoundId: null };
    case "session.not_found":
      return selectedId === msg.sessionId ? { ...state, notFoundId: msg.sessionId } : state;
    case "session.patch":
      return updateSession(state, msg.sessionId, (s) => ({ ...s, ...msg.patch }));
    case "timeline.replaced":
      return updateSession(state, msg.sessionId, (s) => ({
        ...s,
        items: msg.items,
        unloadedTurns: msg.unloadedTurns,
        plans: [],
        usage: undefined,
      }));
    case "timeline.earlier":
      return updateSession(state, msg.sessionId, (s) => {
        // The timeline may have changed since it was asked for.
        if (s.items[0]?.id !== msg.before) return s;
        return { ...s, items: [...msg.items, ...s.items], unloadedTurns: msg.unloadedTurns };
      });
    case "session.rewound":
      return updateSession(state, msg.sessionId, (s) => {
        const kept = { ...s, plans: [], usage: undefined };
        const idx = s.items.findIndex((i) => i.id === msg.itemId);
        if (idx >= 0) return { ...kept, items: s.items.slice(0, idx) };
        const turn = s.unloadedTurns.findIndex((t) => t.turnId === msg.itemId);
        if (turn < 0) return s;
        return { ...kept, items: [], unloadedTurns: s.unloadedTurns.slice(0, turn) };
      });
    case "timeline.update":
      return updateItem(state, msg.sessionId, msg.item.id, () => msg.item);
    case "timeline.add":
      return updateSession(state, msg.sessionId, (s) => {
        const before = msg.beforeId ? s.items.findIndex((i) => i.id === msg.beforeId) : -1;
        const items =
          before >= 0
            ? [...s.items.slice(0, before), msg.item, ...s.items.slice(before)]
            : [...s.items, msg.item];
        return { ...s, items };
      });
    case "timeline.block":
      return updateItem(state, msg.sessionId, msg.itemId, (item) => {
        if (item.kind !== "agent_message" && item.kind !== "notice") return item;
        const blocks = (item.blocks ?? []).slice(0, msg.count);
        if (msg.block) blocks[msg.block.index] = msg.block;
        return { ...item, blocks };
      });
    case "timeline.diffs":
      return updateItem(state, msg.sessionId, msg.itemId, (item) => {
        if (item.kind !== "tool_call") return item;
        const content = item.toolCall.content?.map((c, index) => {
          const update = msg.diffs.find((d) => d.index === index);
          return update && c.type === "diff" ? { ...c, diff: update.diff } : c;
        });
        return { ...item, toolCall: { ...item.toolCall, content } };
      });
    default:
      // `timeline.delta` goes through `appendText`; the rest has no state here.
      return state;
  }
}

/** `state` with each text in `texts`, by item id, appended to that reply or thought of `sessionId`. */
export function appendText(
  state: SessionsState,
  sessionId: string,
  texts: ReadonlyMap<string, string>,
): SessionsState {
  if (texts.size === 0) return state;
  return updateSession(state, sessionId, (s) => ({
    ...s,
    items: s.items.map((item) => {
      const text = texts.get(item.id);
      if (!text || (item.kind !== "agent_message" && item.kind !== "agent_thought")) return item;
      return { ...item, text: item.text + text };
    }),
  }));
}

/** `state` with the item `itemId` of `sessionId` changed by `update`, when it is loaded. */
function updateItem(
  state: SessionsState,
  sessionId: string,
  itemId: string,
  update: (item: TimelineItem) => TimelineItem,
): SessionsState {
  return updateSession(state, sessionId, (s) =>
    s.items.some((item) => item.id === itemId)
      ? { ...s, items: s.items.map((item) => (item.id === itemId ? update(item) : item)) }
      : s,
  );
}

/** `state` with the open session changed by `update`, when it is `sessionId`. */
function updateSession(
  state: SessionsState,
  sessionId: string,
  update: (session: SessionData) => SessionData,
): SessionsState {
  if (state.session?.id !== sessionId) return state;
  const session = update(state.session);
  return session === state.session ? state : { ...state, session };
}
