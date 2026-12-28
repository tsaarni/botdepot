/**
 * The presets of `pnpm mock-agent`: each attaches mock agents to a running BotDepot server and
 * drives their sessions into a known state through `/ws/ui`, the way the browser does.
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { UiToServerMessage } from "../src/protocol/ws-ui.ts";
import {
  type AttachedMock,
  attachMockAgent,
  type MockOptions,
} from "../tests/harness/attach-mock.ts";
import { openUi, serverAt } from "../tests/harness/server-access.ts";
import { SessionClient } from "../tests/harness/session-client.ts";

const mockDir = path.join(process.cwd(), ".cache", "mock-agent");
const registryFile = path.join(mockDir, "sessions.json");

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

/** Attach a mock that keeps running after this process exits, and record it for `clean`. */
async function attachAndRecord(opts: MockOptions): Promise<AttachedMock> {
  const name = `attach-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.log`;
  const mock = await attachMockAgent({ ...opts, logFile: path.join(mockDir, name) });
  const { child, sessionId, url } = mock;
  if (child.pid) record({ pid: child.pid, sessionId, url });
  return mock;
}

/** Attach a detached mock and connect a UI client to its session. */
async function start(opts: PresetOptions, initFlag?: "--fail-init") {
  const mock = await attachAndRecord({
    configDir: opts.configDir,
    agentArgs: [...(opts.agentArgs ?? []), ...(initFlag ? [initFlag] : [])],
  });
  const ui = await SessionClient.connect(serverAt(opts.configDir), mock.sessionId);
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
      await ui.waitFor((v) => v.queuedPrompts.length === 2, "two queued prompts");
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
      await ui.waitFor((v) => v.queuedPrompts.length === 1, "one queued prompt");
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
      await ui.waitFor(
        ({ status, queuedPrompts, items }) =>
          status === "idle" &&
          queuedPrompts.length === 0 &&
          items.filter((i) => i.kind === "user_message").length === turns,
        `${turns} finished prompts`,
        120_000,
      );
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

      const connecting = await attachAndRecord({
        configDir: opts.configDir,
        agentArgs: [...(opts.agentArgs ?? []), "--hang-init"],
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
    const ws = await openUi(serverAt(configDir));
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
