/** One session as a browser tab sees it: its data, kept current over `/ws/ui`, and the messages a tab sends. */
import type { WebSocket } from "ws";
import type {
  ServerToUiMessage,
  SessionData,
  SessionStatus,
  UiToServerMessage,
} from "../../src/protocol/ws-ui.ts";
import { openUi, type ServerAccess } from "./server-access.ts";

export class SessionClient {
  /** When the timeline or the status last changed, in epoch ms. */
  lastChange = Date.now();
  /** The server is gone, or `close` was called: the data stays as it was. */
  isClosed = false;
  private current: SessionData | undefined;
  private readonly ws: WebSocket;
  private readonly sessionId: string;
  private readonly listeners = new Set<() => void>();

  private constructor(ws: WebSocket, sessionId: string) {
    this.ws = ws;
    this.sessionId = sessionId;
    ws.addEventListener("message", (event) => {
      this.apply(JSON.parse(String(event.data)) as ServerToUiMessage);
      for (const listener of this.listeners) listener();
    });
    ws.addEventListener("close", () => {
      this.isClosed = true;
      for (const listener of this.listeners) listener();
    });
  }

  static async connect(server: ServerAccess, sessionId: string): Promise<SessionClient> {
    const client = new SessionClient(await openUi(server), sessionId);
    client.send({ type: "session.subscribe", sessionId });
    await client.until(() => client.current !== undefined, "session data");
    return client;
  }

  get data(): SessionData {
    if (!this.current) throw new Error("The session has no data yet");
    return this.current;
  }

  send(msg: UiToServerMessage): void {
    this.ws.send(JSON.stringify(msg));
  }

  prompt(text: string): void {
    this.send({ type: "prompt.send", sessionId: this.sessionId, text });
  }

  /** Calls `listener` after each message of the server. */
  onChange(listener: () => void): void {
    this.listeners.add(listener);
  }

  /** Waits until `test` holds, which it tries after each message of the server. */
  waitFor(test: (data: SessionData) => boolean, what: string, timeoutMs?: number): Promise<void> {
    return this.until(() => test(this.data), what, timeoutMs);
  }

  waitForText(text: string): Promise<void> {
    return this.waitFor(
      ({ items }) => items.some((i) => i.kind === "agent_message" && i.text.includes(text)),
      `"${text}"`,
    );
  }

  waitForStatus(status: SessionStatus): Promise<void> {
    return this.waitFor((data) => data.status === status, `status ${status}`);
  }

  close(): void {
    this.ws.close();
  }

  private until(test: () => boolean, what: string, timeoutMs = 30_000): Promise<void> {
    if (test()) return Promise.resolve();
    if (this.isClosed) return Promise.reject(new Error(`No connection to wait for ${what}`));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.listeners.delete(check);
        reject(new Error(`Timed out waiting for ${what} (${this.describe()})`));
      }, timeoutMs);
      const check = () => {
        const holds = test();
        if (!holds && !this.isClosed) return;
        clearTimeout(timer);
        this.listeners.delete(check);
        if (holds) resolve();
        else reject(new Error(`The connection closed while waiting for ${what}`));
      };
      this.listeners.add(check);
    });
  }

  private describe(): string {
    if (!this.current) return "no session data";
    const last = this.current.items.at(-1);
    const text = last && ("text" in last ? last.text : "message" in last ? last.message : "");
    return `status ${this.current.status}, last item ${last?.kind ?? "none"}${text ? `: ${text.slice(0, 200)}` : ""}`;
  }

  private apply(msg: ServerToUiMessage): void {
    if (msg.type === "session.data") {
      if (msg.session.id === this.sessionId) this.current = msg.session;
      return;
    }
    const data = this.current;
    if (!data) return;
    if (msg.type === "session.info") {
      if (msg.session.id !== this.sessionId) return;
      if (msg.session.status !== data.status) this.lastChange = Date.now();
      Object.assign(data, msg.session);
      return;
    }
    if (!("sessionId" in msg) || msg.sessionId !== this.sessionId) return;
    switch (msg.type) {
      case "artifact.upsert":
        data.artifacts = [
          ...data.artifacts.filter(({ id }) => id !== msg.artifact.id),
          msg.artifact,
        ];
        return;
      case "session.patch":
        Object.assign(data, msg.patch);
        return;
      case "timeline.replaced":
        data.items = msg.items;
        data.unloadedTurns = msg.unloadedTurns;
        break;
      case "session.rewound":
        // An unknown prompt drops nothing.
        if (data.items.some((i) => i.id === msg.itemId))
          data.items = data.items.slice(
            0,
            data.items.findIndex((i) => i.id === msg.itemId),
          );
        break;
      case "timeline.update":
        data.items = data.items.map((i) => (i.id === msg.item.id ? msg.item : i));
        break;
      case "timeline.add": {
        const before = msg.beforeId ? data.items.findIndex((i) => i.id === msg.beforeId) : -1;
        data.items.splice(before >= 0 ? before : data.items.length, 0, msg.item);
        break;
      }
      case "timeline.delta": {
        const item = data.items.find((i) => i.id === msg.itemId);
        if (item?.kind === "agent_message" || item?.kind === "agent_thought")
          item.text += msg.delta;
        break;
      }
      default:
        return;
    }
    this.lastChange = Date.now();
  }
}
