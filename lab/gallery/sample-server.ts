/**
 * A stand-in for the server inside a page: it answers the app's own store over a `WebSocket` of its
 * own, and requests for files from the sample workspace, so that components which read the store,
 * and the whole `App`, work without a server.
 */
import type {
  ColorScheme,
  ServerToUiMessage,
  SessionData,
  SessionInfo,
  TeamMember,
  UiToServerMessage,
} from "../../src/protocol/ws-ui.ts";
import { connectSessions, selectSession } from "../../src/web/data/state/session-store.ts";
import { serveSampleFiles } from "./sample-files.ts";
import { agents, OPEN_SESSION, sampleSession, sessions, team } from "./sample-session.ts";

const byId = new Map(sessions.map((session) => [session.id, session]));
/** The team of each session that is in one. */
const teams = new Map<string, Set<string>>();
join(team);
let colorScheme: ColorScheme = "system";
let count = 0;

/** Connects the store of the page to the sample sessions, with one of them open. */
export function connectSampleServer(scheme: ColorScheme): void {
  colorScheme = scheme;
  // A page of the lab never talks to a server, so this can replace the browser's class.
  Object.assign(globalThis, { WebSocket: SampleSocket });
  serveSampleFiles();
  selectSession(OPEN_SESSION);
  connectSessions({ onRemoved: () => {} });
}

class SampleSocket extends EventTarget {
  static readonly OPEN = 1;
  readyState = 0;

  constructor() {
    super();
    queueMicrotask(() => {
      if (this.readyState !== 0) return;
      this.readyState = SampleSocket.OPEN;
      this.reply({
        type: "server.info",
        userName: "you",
        launch: { agents, hostname: "laptop" },
        ui: { colorScheme, lineEditing: "browser", workSteps: "steps" },
      });
      this.reply({ type: "session.list", sessions: [...byId.values()].map(info) });
      this.dispatchEvent(new Event("open"));
    });
  }

  send(text: string): void {
    const msg: UiToServerMessage = JSON.parse(text);
    // Later, as over a network: the store may still be in the middle of the call that sent it.
    queueMicrotask(() => answer(msg, (reply) => this.reply(reply)));
  }

  close(): void {
    this.readyState = 3;
  }

  private reply(msg: ServerToUiMessage): void {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(msg) }));
  }
}

/** Does what a message asks for. It ignores the messages that no story needs. */
function answer(msg: UiToServerMessage, reply: (msg: ServerToUiMessage) => void): void {
  const showAll = () => {
    for (const session of byId.values()) reply({ type: "session.info", session: info(session) });
  };
  switch (msg.type) {
    case "session.subscribe": {
      const session = msg.sessionId ? byId.get(msg.sessionId) : undefined;
      if (session)
        reply({ type: "session.data", session: { ...session, team: teamOf(session.id) } });
      return;
    }
    case "prompt.send": {
      count += 1;
      const item = {
        kind: "user_message" as const,
        id: `prompt-${count}`,
        text: msg.text,
        timestamp: Date.now(),
      };
      byId.get(msg.sessionId)?.items.push(item);
      reply({ type: "timeline.upsert", sessionId: msg.sessionId, item });
      return;
    }
    case "team.add":
      leave(msg.memberId);
      join([...(teams.get(msg.sessionId) ?? [msg.sessionId]), msg.memberId]);
      showAll();
      return;
    case "team.remove":
      leave(msg.memberId);
      showAll();
      return;
    case "session.launch": {
      count += 1;
      const id = `new-${count}`;
      const agent = agents.find((one) => one.id === msg.agentId);
      byId.set(
        id,
        sampleSession({
          id,
          title: `New session ${count}`,
          agentName: agent?.name,
          command: msg.agentId,
          updatedAt: Date.now(),
        }),
      );
      if (msg.teamWith) join([...(teams.get(msg.teamWith) ?? [msg.teamWith]), id]);
      showAll();
      reply({ type: "session.launched", requestId: msg.requestId, sessionId: id });
    }
  }
}

function join(ids: string[]): void {
  const members = new Set(ids);
  for (const id of ids) teams.set(id, members);
}

function leave(id: string): void {
  const members = teams.get(id);
  members?.delete(id);
  teams.delete(id);
  // One session alone is no team.
  if (members?.size === 1) for (const last of members) teams.delete(last);
}

/** The other members of the session's team, as the server lists them. */
function teamOf(id: string): TeamMember[] | undefined {
  const members = teams.get(id);
  if (!members) return undefined;
  return [...members].flatMap((member) => {
    const session = byId.get(member);
    if (!session || member === id) return [];
    const { name, title, agentName, status } = session;
    return [{ sessionId: member, name, title, agentName, status }];
  });
}

/** What the session list knows of a session. */
function info(session: SessionData): SessionInfo {
  const { id, title, name, cwd, displayCwd, command, args, agentName, hostname } = session;
  const { status, createdAt, updatedAt, features } = session;
  return {
    ...{ id, title, name, cwd, displayCwd, command, args, agentName, hostname },
    ...{ status, createdAt, updatedAt, features, team: teamOf(id) },
  };
}
