/** An isolated BotDepot server for the team chat eval, and a client that drives it as the browser does. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { createServer } from "vite";
import { WebSocket } from "ws";
import type {
  ServerToUiMessage,
  SessionData,
  UiToServerMessage,
} from "../../src/protocol/ws-ui.ts";

/** How long all sessions must stay idle and quiet before a scenario counts as finished. */
const SETTLE_MS = 5_000;
const SCENARIO_TIMEOUT_MS = 240_000;

export interface Server {
  port: number;
  /** The auth token, which `/ws/ui` takes in place of the browser login cookie. */
  token: string;
  close(): Promise<void>;
}

async function freePort(): Promise<number> {
  const srv = net.createServer();
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const { port } = srv.address() as net.AddressInfo;
  await new Promise((resolve) => srv.close(resolve));
  return port;
}

/** Starts a server that keeps its configuration and state in `dir`. One for each process, since it reads the environment. */
export async function startServer(
  dir: string,
  tools: string,
  agents: readonly string[],
): Promise<Server> {
  const config = path.join(dir, "config");
  const state = path.join(dir, "state");
  mkdirSync(config, { recursive: true });
  mkdirSync(state, { recursive: true });
  writeFileSync(
    path.join(config, "config.yaml"),
    `tools: ${tools}\nagents:\n${[...new Set(agents)].map((id) => `  ${id}: {}`).join("\n")}\n`,
  );
  const port = await freePort();
  process.env.BOTDEPOT_CONFIG_DIR = config;
  process.env.BOTDEPOT_STATE_DIR = state;
  process.env.BOTDEPOT_VITE_CACHE_DIR = path.join(dir, "vite");
  process.env.BOTDEPOT_LISTEN = `127.0.0.1:${port}`;
  const server = await createServer({ logLevel: "error" });
  await server.listen();
  const { token } = JSON.parse(readFileSync(path.join(config, "server.json"), "utf8")) as {
    token: string;
  };
  return { port, token, close: () => server.close() };
}

async function open({ port, token }: Server): Promise<WebSocket> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/ui`, {
    headers: { authorization: `Bearer ${token}` },
  });
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  return ws;
}

/**
 * The sessions as `/ws/ui` clients see them, kept current from the server's messages. A
 * connection follows one session, as a browser tab does, so each session gets its own.
 */
export class Ui {
  readonly sessions = new Map<string, SessionData>();
  /** Launches and answers; it follows no session. */
  private readonly control: WebSocket;
  private readonly subscribed: WebSocket[] = [];
  private listeners = new Set<(msg: ServerToUiMessage) => void>();
  /** When the last timeline change arrived, to tell when every agent has gone quiet. */
  lastChange = Date.now();

  private readonly server: Server;

  private constructor(server: Server, control: WebSocket) {
    this.server = server;
    this.control = control;
    this.listen(control);
  }

  static async connect(server: Server): Promise<Ui> {
    return new Ui(server, await open(server));
  }

  send(msg: UiToServerMessage): void {
    this.control.send(JSON.stringify(msg));
  }

  private listen(ws: WebSocket): void {
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data)) as ServerToUiMessage;
      this.apply(msg);
      for (const listener of this.listeners) listener(msg);
    });
  }

  /** Launch `agentId` in the directory `cwd` and subscribe to its session; resolves with its id. */
  async launch(agentId: string, cwd: string): Promise<string> {
    const requestId = Math.random().toString(36).slice(2);
    const launched = this.next((msg) => {
      if (msg.type === "launch.failed" && msg.requestId === requestId) {
        throw new Error(`Launching ${agentId} failed: ${msg.error}`);
      }
      return msg.type === "session.launched" && msg.requestId === requestId
        ? msg.sessionId
        : undefined;
    }, 30_000);
    this.send({ type: "session.launch", requestId, agentId, cwd });
    const sessionId = await launched;
    const ws = await open(this.server);
    this.listen(ws);
    this.subscribed.push(ws);
    ws.send(JSON.stringify({ type: "session.subscribe", sessionId } satisfies UiToServerMessage));
    await this.until(() => this.sessions.get(sessionId)?.status === "idle", 120_000, "agent ready");
    return sessionId;
  }

  /** Resolve with the first value `pick` returns for an incoming message. */
  next<T>(pick: (msg: ServerToUiMessage) => T | undefined, timeoutMs: number): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.listeners.delete(listener);
        reject(new Error("Timed out waiting for the server"));
      }, timeoutMs);
      const listener = (msg: ServerToUiMessage) => {
        try {
          const value = pick(msg);
          if (value === undefined) return;
          clearTimeout(timer);
          this.listeners.delete(listener);
          resolve(value);
        } catch (err) {
          clearTimeout(timer);
          this.listeners.delete(listener);
          reject(err);
        }
      };
      this.listeners.add(listener);
    });
  }

  /** Poll until `test` holds. */
  async until(test: () => boolean, timeoutMs: number, what: string): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!test()) {
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  /** Wait until the sessions `ids` are idle, with nothing queued, and the timelines stopped changing. */
  settle(ids: string[]): Promise<void> {
    return this.until(
      () =>
        Date.now() - this.lastChange > SETTLE_MS &&
        ids.every((id) => {
          const s = this.sessions.get(id);
          return s?.status === "idle" && s.queuedPrompts.length === 0;
        }),
      SCENARIO_TIMEOUT_MS,
      "the agents to finish",
    );
  }

  close(): void {
    for (const ws of [this.control, ...this.subscribed]) ws.close();
  }

  private apply(msg: ServerToUiMessage): void {
    switch (msg.type) {
      case "session.data":
        this.sessions.set(msg.session.id, structuredClone(msg.session));
        this.answerPermissions(msg.session.id);
        return;
      case "session.info": {
        const s = this.sessions.get(msg.session.id);
        if (s) Object.assign(s, msg.session);
        return;
      }
      case "session.patch": {
        const s = this.sessions.get(msg.sessionId);
        if (!s) return;
        Object.assign(s, msg.patch);
        this.answerPermissions(msg.sessionId);
        return;
      }
      case "timeline.replaced": {
        const s = this.sessions.get(msg.sessionId);
        if (s) s.items = [...msg.items];
        return;
      }
      case "timeline.upsert": {
        const s = this.sessions.get(msg.sessionId);
        if (!s) return;
        const idx = s.items.findIndex((i) => i.id === msg.item.id);
        if (idx >= 0) s.items[idx] = msg.item;
        else s.items.push(msg.item);
        this.lastChange = Date.now();
        return;
      }
      case "timeline.delta": {
        const item = this.sessions.get(msg.sessionId)?.items.find((i) => i.id === msg.itemId);
        if (item && (item.kind === "agent_message" || item.kind === "agent_thought")) {
          item.text += msg.delta;
        }
        this.lastChange = Date.now();
        return;
      }
      default:
        return;
    }
  }

  /** Allow every tool call once, so a run needs nobody at the keyboard. */
  private answerPermissions(sessionId: string): void {
    for (const req of this.sessions.get(sessionId)?.permissionRequests ?? []) {
      const option = req.options.find((o) => o.kind === "allow_once") ?? req.options[0];
      this.send({
        type: "permission.respond",
        sessionId,
        requestId: req.requestId,
        optionId: option?.optionId ?? null,
      });
    }
  }
}
