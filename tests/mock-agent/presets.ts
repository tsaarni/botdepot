/**
 * Attach the mock agent (`tests/mock-agent/mock-agent.ts`) to a running BotDepot server and drive
 * its sessions into a known state through `/ws/ui`, the way the browser does. Used by
 * `scripts/mock-agent.ts` and the browser tests.
 */

import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { WebSocket } from "ws";
import type {
  ServerToUiMessage,
  SessionStatus,
  TimelineItem,
  UiToServerMessage,
} from "../../src/protocol/ws-ui.ts";
import { discoverServerConfig } from "../../src/shared/paths.ts";

const root = process.cwd();
const mockDir = path.join(root, ".cache", "mock-agent");
const registryFile = path.join(mockDir, "sessions.json");

export interface MockOptions {
  /** The server's config dir; by default `server.json` is discovered as `botdepot attach` does. */
  configDir?: string;
  /** Mock agent flags, such as `--steer none` or `--hang-init`. */
  agentArgs?: string[];
  /** Extra `botdepot attach` flags, such as `--continue <id>`. */
  attachArgs?: string[];
  /** Keep the agent running after this process exits, and record it for `clean`. */
  detached?: boolean;
}

export interface AttachedMock {
  url: string;
  sessionId: string;
  child: ChildProcess;
}

/** Run `botdepot attach` with the mock agent and wait for its session URL. */
export async function attachMockAgent(opts: MockOptions = {}): Promise<AttachedMock> {
  const args = [
    "src/cli/index.ts",
    "attach",
    ...(opts.configDir ? ["--config-dir", opts.configDir] : []),
    ...(opts.attachArgs ?? []),
    "--",
    process.execPath,
    "tests/mock-agent/mock-agent.ts",
    ...(opts.agentArgs ?? []),
  ];
  let child: ChildProcess;
  let readLog: () => string;
  if (opts.detached) {
    mkdirSync(mockDir, { recursive: true });
    const logFile = path.join(
      mockDir,
      `attach-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.log`,
    );
    const fd = openSync(logFile, "w");
    child = spawn(process.execPath, args, { cwd: root, detached: true, stdio: ["ignore", fd, fd] });
    closeSync(fd);
    child.unref();
    readLog = () => readFileSync(logFile, "utf8");
  } else {
    child = spawn(process.execPath, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    readLog = () => stderr;
  }

  const url = await new Promise<string>((resolve, reject) => {
    const timer = setInterval(check, 50);
    const deadline = Date.now() + 10_000;
    child.once("exit", (code) => {
      clearInterval(timer);
      reject(new Error(`attach exited early (${code}):\n${readLog()}`));
    });
    function check() {
      const match = /Session ready:\s*(http\S+)/.exec(readLog());
      if (match?.[1]) {
        clearInterval(timer);
        resolve(match[1]);
      } else if (Date.now() > deadline) {
        clearInterval(timer);
        reject(new Error(`Timed out waiting for the session URL:\n${readLog()}`));
      }
    }
  });
  const sessionId = new URL(url).pathname.split("/").pop() ?? "";
  if (opts.detached && child.pid) record({ pid: child.pid, sessionId, url });
  return { url, sessionId, child };
}

interface RegistryEntry {
  pid: number;
  sessionId: string;
  url: string;
}

function readRegistry(): RegistryEntry[] {
  try {
    return JSON.parse(readFileSync(registryFile, "utf8")) as RegistryEntry[];
  } catch {
    return [];
  }
}

function record(entry: RegistryEntry): void {
  mkdirSync(mockDir, { recursive: true });
  writeFileSync(registryFile, JSON.stringify([...readRegistry(), entry], null, 2));
}

/** A session as one `/ws/ui` subscriber sees it. */
interface SessionView {
  status?: SessionStatus;
  items: TimelineItem[];
  queued: number;
  permissions: number;
}

/** A `/ws/ui` client subscribed to one session. */
export class UiClient {
  private readonly ws: WebSocket;
  private readonly sessionId: string;
  private readonly view: SessionView = { items: [], queued: 0, permissions: 0 };
  private listeners = new Set<() => void>();

  private constructor(ws: WebSocket, sessionId: string) {
    this.ws = ws;
    this.sessionId = sessionId;
    ws.addEventListener("message", (event) => {
      this.apply(JSON.parse(String(event.data)) as ServerToUiMessage);
      for (const listener of this.listeners) listener();
    });
  }

  static async connect(sessionId: string, configDir?: string): Promise<UiClient> {
    const { config } = discoverServerConfig(configDir);
    const ws = new WebSocket(`${config.url.replace(/^http/, "ws")}/ws/ui`, {
      headers: { authorization: `Bearer ${config.token}` },
    });
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve, { once: true });
      ws.addEventListener("error", reject, { once: true });
    });
    const client = new UiClient(ws, sessionId);
    client.send({ type: "session.subscribe", sessionId });
    await client.waitFor((v) => v.status !== undefined, "session data");
    return client;
  }

  send(msg: UiToServerMessage): void {
    this.ws.send(JSON.stringify(msg));
  }

  prompt(text: string, steer = false): void {
    this.send({
      type: "prompt.send",
      sessionId: this.sessionId,
      text,
      ...(steer ? { steer } : {}),
    });
  }

  /** All agent message text so far. */
  agentText(): string {
    return this.view.items.map((i) => (i.kind === "agent_message" ? i.text : "")).join("");
  }

  waitFor(test: (view: SessionView) => boolean, what: string, timeoutMs = 30_000): Promise<void> {
    if (test(this.view)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.listeners.delete(check);
        const items = this.view.items.map(
          (i) => `${i.kind}: ${"text" in i ? i.text.slice(0, 80) : ""}`,
        );
        reject(
          new Error(
            `Timed out waiting for ${what} (status ${this.view.status})\n${items.join("\n")}`,
          ),
        );
      }, timeoutMs);
      const check = () => {
        if (!test(this.view)) return;
        clearTimeout(timer);
        this.listeners.delete(check);
        resolve();
      };
      this.listeners.add(check);
    });
  }

  waitForText(text: string): Promise<void> {
    return this.waitFor(() => this.agentText().includes(text), `"${text}"`);
  }

  waitForStatus(status: SessionStatus): Promise<void> {
    return this.waitFor((v) => v.status === status, `status ${status}`);
  }

  /** Wait until the timeline has `prompts` user messages, none queued, and the agent is idle. */
  waitForPrompts(prompts: number): Promise<void> {
    return this.waitFor(
      (v) =>
        v.status === "idle" &&
        v.queued === 0 &&
        v.items.filter((i) => i.kind === "user_message").length === prompts,
      `${prompts} finished prompts`,
      120_000,
    );
  }

  close(): void {
    this.ws.close();
  }

  private apply(msg: ServerToUiMessage): void {
    const v = this.view;
    switch (msg.type) {
      case "session.data":
        if (msg.session.id !== this.sessionId) return;
        v.status = msg.session.status;
        v.items = msg.session.items;
        v.queued = msg.session.queuedPrompts.length;
        v.permissions = msg.session.permissionRequests.length;
        return;
      case "session.info":
        if (msg.session.id === this.sessionId) v.status = msg.session.status;
        return;
      case "session.patch":
        if (msg.sessionId !== this.sessionId) return;
        if (msg.patch.queuedPrompts) v.queued = msg.patch.queuedPrompts.length;
        if (msg.patch.permissionRequests) v.permissions = msg.patch.permissionRequests.length;
        return;
      case "timeline.replaced":
        if (msg.sessionId === this.sessionId) v.items = [...msg.items];
        return;
      case "timeline.upsert": {
        if (msg.sessionId !== this.sessionId) return;
        const idx = v.items.findIndex((i) => i.id === msg.item.id);
        if (idx >= 0) v.items[idx] = msg.item;
        else v.items.push(msg.item);
        return;
      }
      case "timeline.delta": {
        if (msg.sessionId !== this.sessionId) return;
        const item = v.items.find((i) => i.id === msg.itemId);
        if (item && (item.kind === "agent_message" || item.kind === "agent_thought")) {
          item.text += msg.delta;
        }
        return;
      }
      default:
        return;
    }
  }
}

/** A preset's result: the sessions it made, each with a note on what to try. */
export interface PresetSession {
  url: string;
  note: string;
}

export interface PresetOptions {
  configDir?: string;
  /** Mock agent flags for every session the preset starts. */
  agentArgs?: string[];
  /** Prompts for `long-session`. */
  turns?: number;
}

type Preset = (opts: PresetOptions) => Promise<PresetSession[]>;

/** Attach a detached mock and connect a UI client to its session. */
async function start(opts: PresetOptions, initFlag?: "--fail-init") {
  const mock = await attachMockAgent({
    configDir: opts.configDir,
    agentArgs: [...(opts.agentArgs ?? []), ...(initFlag ? [initFlag] : [])],
    detached: true,
  });
  const ui = await UiClient.connect(mock.sessionId, opts.configDir);
  if (!initFlag) await ui.waitForStatus("idle");
  return { mock, ui };
}

const LONG_SESSION_PROMPTS = [
  "Explain how the session store persists records",
  "/tools 4",
  "/long 6",
  "How does the adapter pick a steering route?",
  "/diff",
  "/long 2",
  "/tools 7",
  "Summarize what changed",
];

export const presets: Record<string, { description: string; run: Preset }> = {
  blank: {
    description: "A fresh mock session to drive by hand (try /help)",
    async run(opts) {
      const { mock, ui } = await start(opts);
      ui.close();
      return [{ url: mock.url, note: "idle; type /help for the commands" }];
    },
  },
  steering: {
    description: "A turn that runs until Stop, with two prompts queued, ready to steer",
    async run(opts) {
      const { mock, ui } = await start(opts);
      ui.prompt("/forever");
      await ui.waitForText("Tick 1.");
      ui.prompt("Also add a unit test for the store");
      ui.prompt("Keep the old jsonl format");
      await ui.waitFor((v) => v.queued === 2, "two queued prompts");
      ui.close();
      return [
        {
          url: mock.url,
          note: "running; press Steer on a queued prompt or ⌘Enter a draft",
        },
      ];
    },
  },
  permission: {
    description: "A turn waiting for permission with a prompt queued (Steer is disabled)",
    async run(opts) {
      const { mock, ui } = await start(opts);
      ui.prompt("/permission always");
      await ui.waitForStatus("waiting_permission");
      ui.prompt("Then run the tests");
      await ui.waitFor((v) => v.queued === 1, "one queued prompt");
      ui.close();
      return [{ url: mock.url, note: "waiting for permission, one prompt queued" }];
    },
  },
  "long-session": {
    description: "Many finished turns of mixed length (--turns, default 40)",
    async run(opts) {
      const { mock, ui } = await start(opts);
      const turns = opts.turns ?? 40;
      for (let i = 0; i < turns; i++) {
        ui.prompt(LONG_SESSION_PROMPTS[i % LONG_SESSION_PROMPTS.length]);
      }
      await ui.waitForPrompts(turns);
      ui.close();
      return [{ url: mock.url, note: `${turns} finished turns` }];
    },
  },
  statuses: {
    description: "One session in each status",
    async run(opts) {
      const out: PresetSession[] = [];

      const idle = await start(opts);
      idle.ui.prompt("Hello");
      await idle.ui.waitForText("Turn 1 of this conversation.");
      await idle.ui.waitForStatus("idle");
      out.push({ url: idle.mock.url, note: "idle" });

      const connecting = await attachMockAgent({
        configDir: opts.configDir,
        agentArgs: [...(opts.agentArgs ?? []), "--hang-init"],
        detached: true,
      });
      out.push({ url: connecting.url, note: "connecting (the agent never answers initialize)" });

      const running = await start(opts);
      running.ui.prompt("/forever");
      await running.ui.waitForText("Tick 1.");
      out.push({ url: running.mock.url, note: "running" });

      const permission = await start(opts);
      permission.ui.prompt("/permission");
      await permission.ui.waitForStatus("waiting_permission");
      out.push({ url: permission.mock.url, note: "waiting for permission" });

      const disconnected = await start(opts);
      disconnected.mock.child.kill("SIGKILL");
      await disconnected.ui.waitForStatus("disconnected");
      out.push({ url: disconnected.mock.url, note: "disconnected (attach was killed)" });

      const failed = await start(opts, "--fail-init");
      await failed.ui.waitForStatus("error");
      out.push({ url: failed.mock.url, note: "error (the agent refused initialize)" });

      const ended = await start(opts);
      ended.ui.prompt("/crash");
      await ended.ui.waitForStatus("ended");
      out.push({ url: ended.mock.url, note: "ended (the agent exited)" });

      for (const c of [idle, running, permission, disconnected, failed, ended]) c.ui.close();
      return out;
    },
  },
};

/** Stop every recorded mock agent and delete its session. */
export async function cleanMockAgents(configDir?: string): Promise<number> {
  const entries = readRegistry();
  for (const e of entries) {
    try {
      process.kill(e.pid, "SIGINT");
    } catch {
      // Already gone.
    }
  }
  if (entries.length > 0) {
    const { config } = discoverServerConfig(configDir);
    const ws = new WebSocket(`${config.url.replace(/^http/, "ws")}/ws/ui`, {
      headers: { authorization: `Bearer ${config.token}` },
    });
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve, { once: true });
      ws.addEventListener("error", reject, { once: true });
    });
    const msg: UiToServerMessage = {
      type: "sessions.delete",
      sessionIds: entries.map((e) => e.sessionId),
    };
    ws.send(JSON.stringify(msg));
    await new Promise((resolve) => setTimeout(resolve, 300));
    ws.close();
  }
  rmSync(mockDir, { recursive: true, force: true });
  return entries.length;
}
