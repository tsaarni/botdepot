/** `UiClients`, the browsers connected over `/ws/ui`: what each one views, asks for, and is sent. */
import os from "node:os";
import type { WebSocket } from "ws";
import type { ConnectInfo, ServerToUiMessage, UiToServerMessage } from "../../protocol/ws-ui.ts";
import { builtinAgents } from "../agent/agent-commands.ts";
import { sessionName } from "../conversation/session-name.ts";
import type { Session } from "../sessions/session.ts";
import type { SessionHub } from "../sessions/session-hub.ts";
import { parseJsonObject } from "./requests.ts";

interface UiClientState {
  subscribedSessionId: string | null;
}

/** The ids in a list that a browser sent; none when it is not a list. */
function ids(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((id) => typeof id === "string") : [];
}

export class UiClients {
  private readonly clients = new Map<WebSocket, UiClientState>();
  private readonly hub: SessionHub;
  private readonly connectInfo: () => ConnectInfo | undefined;

  /** `connectInfo` returns the attach info that browsers show. */
  constructor(hub: SessionHub, connectInfo: () => ConnectInfo | undefined) {
    this.hub = hub;
    this.connectInfo = connectInfo;
  }

  /** Send every browser the server's info again, after the attach info or the config changed. */
  sendServerInfo(): void {
    for (const ws of this.clients.keys()) send(ws, this.serverInfo());
  }

  connect(ws: WebSocket): void {
    const state: UiClientState = { subscribedSessionId: null };
    this.clients.set(ws, state);
    send(ws, this.serverInfo());
    send(ws, { type: "session.list", sessions: this.hub.list() });
    ws.on("message", (raw) => {
      const msg = parseJsonObject(raw.toString("utf8")) as UiToServerMessage | undefined;
      if (msg) this.handleMessage(ws, state, msg);
    });
    ws.on("close", () => this.clients.delete(ws));
  }

  private handleMessage(ws: WebSocket, state: UiClientState, msg: UiToServerMessage): void {
    // Every message that names a session uses `sessionId`.
    const { sessionId } = msg as { sessionId?: string | null };
    const session = sessionId ? this.hub.get(sessionId) : undefined;
    switch (msg.type) {
      case "session.subscribe": {
        state.subscribedSessionId = msg.sessionId;
        if (msg.sessionId) {
          if (!session) {
            send(ws, { type: "session.not_found", sessionId: msg.sessionId });
            return;
          }
          const range = { until: ids(msg.until) };
          void session.formatReplies(range).then(() => {
            // Meanwhile the browser may have moved on, and the session may have been
            // deleted or continued as a new `Session` under the same id.
            const current = this.hub.get(session.id);
            if (current && state.subscribedSessionId === session.id) {
              const data = current.data(range);
              const linkedArtifacts = this.hub.linkedArtifacts(session.id, current.items);
              send(ws, {
                type: "session.data",
                session: linkedArtifacts ? { ...data, linkedArtifacts } : data,
              });
              current.formatOldDiffs(range);
            }
          });
        }
        return;
      }
      case "timeline.load": {
        const { before, until } = msg;
        if (typeof before !== "string") return;
        const range = { before, until: ids([until]) };
        void session?.formatReplies(range).then(() => {
          const current = this.hub.get(session.id);
          if (!current || state.subscribedSessionId !== session.id) return;
          const { id: sessionId } = current;
          send(ws, { type: "timeline.earlier", sessionId, before, ...current.window(range) });
          current.formatOldDiffs(range);
        });
        return;
      }
      case "session.launch": {
        this.answerLaunch(ws, msg.requestId, this.hub.launch(msg.agentId, msg.cwd, msg.teamWith));
        return;
      }
      case "session.continue": {
        this.answerLaunch(ws, msg.requestId, this.hub.continueLaunched(msg.sessionId));
        return;
      }
      case "session.terminate": {
        session?.terminate();
        return;
      }
      case "sessions.delete": {
        this.hub.delete(msg.sessionIds);
        return;
      }
      case "sessions.clear_ended": {
        this.hub.deleteEnded();
        return;
      }
      case "prompt.send": {
        if (session)
          void (msg.steer
            ? session.steerPrompt(msg.text, msg.attachments, msg.references)
            : session.sendPrompt(msg.text, msg.attachments, msg.references));
        return;
      }
      case "prompt.steer": {
        void session?.steerQueuedPrompt(msg.promptId);
        return;
      }
      case "prompt.dequeue": {
        session?.dequeuePrompt(msg.promptId);
        return;
      }
      case "prompt.cancel": {
        void session?.cancel();
        return;
      }
      case "session.copy": {
        this.hub.copy(msg.sessionId);
        return;
      }
      case "session.rename": {
        session?.rename(msg.title);
        return;
      }
      case "team.add": {
        session?.addToTeam(msg.memberId);
        return;
      }
      case "team.remove": {
        session?.removeFromTeam(msg.memberId);
        return;
      }
      case "prompt.rewind": {
        void session?.rewind(msg.itemId);
        return;
      }
      case "conversations.delete": {
        const ids = msg.conversationIds;
        session?.deleteEarlierConversations(
          Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : undefined,
        );
        return;
      }
      case "conversation.resume": {
        void session?.resumeConversation(msg.conversationId);
        return;
      }
      case "prompt.edit": {
        void session?.editPrompt(msg.itemId, msg.text, msg.attachments, msg.references);
        return;
      }
      case "quota.refresh": {
        void session?.refreshQuota();
        return;
      }
      case "config.set": {
        void session?.setConfigOption(msg.configId, msg.value);
        return;
      }
      case "config.default": {
        if (session) this.hub.setConfigDefault(session, msg.configId, msg.value);
        return;
      }
      case "permission.respond": {
        session?.respondToPermission(msg.requestId, msg.optionId, msg.scope);
        return;
      }
      case "elicitation.respond": {
        session?.respondToElicitation(msg.requestId, msg.response);
        return;
      }
    }
  }

  /** Tell the asking browser the session it started, or why none did. */
  private answerLaunch(
    ws: WebSocket,
    requestId: string,
    result: { session: Session } | { error: string },
  ): void {
    if ("error" in result) send(ws, { type: "launch.failed", requestId, error: result.error });
    else send(ws, { type: "session.launched", requestId, sessionId: result.session.id });
  }

  /** `launch` is sent only while `launch.enabled`, which applies to every browser alike. */
  private serverInfo(): ServerToUiMessage {
    const launchAgents = this.hub.launchAgents.map((a) => ({
      id: a.id,
      name: a.name,
      command: a.command,
      args: a.args,
      attachEnv: this.hub.config.agents[a.id]?.env ? {} : { ...builtinAgents[a.id]?.env },
    }));
    return {
      type: "server.info",
      connectInfo: this.connectInfo(),
      ui: this.hub.config.ui,
      userName: userName(),
      ...(this.hub.config.launch.enabled
        ? { launch: { agents: launchAgents, hostname: os.hostname() } }
        : {}),
    };
  }

  /** Send `msg` to every browser, or a message about one session to the browsers viewing it. */
  broadcast(msg: ServerToUiMessage): void {
    const payload = JSON.stringify(msg);
    const viewed = "sessionId" in msg && msg.sessionId ? new Set([msg.sessionId]) : undefined;
    // Teammates show each other's diagrams and files in team messages.
    if (viewed && msg.type === "artifact.upsert") {
      for (const id of this.hub.teams.teammateIds(msg.sessionId)) viewed.add(id);
    }
    for (const [ws, { subscribedSessionId }] of this.clients) {
      if (ws.readyState !== ws.OPEN) continue;
      if (viewed && !(subscribedSessionId && viewed.has(subscribedSessionId))) continue;
      ws.send(payload);
    }
  }
}

function send(ws: WebSocket, msg: ServerToUiMessage): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

/** The server process's login name as an `@name`-safe word, or `you` when it has none. */
function userName(): string {
  let name = "";
  try {
    name = os.userInfo().username;
  } catch {
    // `os.userInfo()` throws when the uid has no passwd entry, as in some containers.
  }
  name ||= process.env.USER || process.env.LOGNAME || "";
  return /[a-z0-9]/i.test(name) ? sessionName(name) : "you";
}
