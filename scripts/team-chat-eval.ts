/**
 * `pnpm eval:team-chat`: run team chat scenarios against real agents, end to end. Starts an
 * isolated BotDepot server, launches two agents through `/ws/ui` as the browser does, picks a
 * cheap model, links them with `/invite`, and sends each scenario's prompts.
 * Prints the prompts and both transcripts (thinking included) and writes them to
 * `.cache/team-chat-eval/`. Exits 1 only when the run itself fails.
 *
 *   pnpm eval:team-chat [--agent copilot] [--guest-agent <id>] [--model mai-code-2-flash]
 *                       [--effort low] [--tools mcp|cli] [--only <scenario>]
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { createServer } from "vite";
import { WebSocket } from "ws";
import type {
  ServerToUiMessage,
  SessionData,
  TimelineItem,
  UiToServerMessage,
} from "../src/protocol/ws-ui.ts";
import {
  groupChatIntro,
  memberJoin,
  sentMessageNote,
  teamMessage,
} from "../src/server/prompts/prompts.ts";
import { formatPost } from "../src/shared/team-frame.ts";

const { values: opts } = parseArgs({
  options: {
    agent: { type: "string", default: "copilot" },
    "guest-agent": { type: "string" },
    model: { type: "string", default: "mai-code-2-flash" },
    effort: { type: "string", default: "low" },
    tools: { type: "string", default: "mcp" },
    only: { type: "string" },
  },
});
if (opts.tools !== "mcp" && opts.tools !== "cli") throw new Error("--tools must be mcp or cli");
const tools = opts.tools;
const hostAgent = opts.agent;
const guestAgent = opts["guest-agent"] ?? hostAgent;

const root = process.cwd();
const outDir = path.join(root, ".cache", "team-chat-eval");
const runDir = path.join(outDir, `run-${process.pid}`);
// Outside the repository, so the agents do not read its AGENTS.md.
const workDir = path.join(os.tmpdir(), `botdepot-team-chat-eval-${process.pid}`);

/** How long all sessions must stay idle and quiet before a scenario counts as finished. */
const SETTLE_MS = 5_000;
const SCENARIO_TIMEOUT_MS = 240_000;

async function freePort(): Promise<number> {
  const srv = net.createServer();
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const { port } = srv.address() as net.AddressInfo;
  await new Promise((resolve) => srv.close(resolve));
  return port;
}

rmSync(runDir, { recursive: true, force: true });
mkdirSync(path.join(runDir, "config"), { recursive: true });
mkdirSync(path.join(runDir, "state"), { recursive: true });
mkdirSync(workDir, { recursive: true });
writeFileSync(
  path.join(runDir, "config", "config.yaml"),
  `tools: ${tools}\nagents:\n${[...new Set([hostAgent, guestAgent])].map((id) => `  ${id}: {}`).join("\n")}\n`,
);
const port = await freePort();
process.env.BOTDEPOT_CONFIG_DIR = path.join(runDir, "config");
process.env.BOTDEPOT_STATE_DIR = path.join(runDir, "state");
process.env.BOTDEPOT_VITE_CACHE_DIR = path.join(runDir, "vite");
process.env.BOTDEPOT_LISTEN = `127.0.0.1:${port}`;

const server = await createServer({ logLevel: "error" });
await server.listen();

/** The server's auth token, which `/ws/ui` takes in place of the browser login cookie. */
const { token } = JSON.parse(
  readFileSync(path.join(process.env.BOTDEPOT_CONFIG_DIR, "server.json"), "utf8"),
) as { token: string };

async function open(): Promise<WebSocket> {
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
class Ui {
  readonly sessions = new Map<string, SessionData>();
  /** Launches and answers; it follows no session. */
  private readonly control: WebSocket;
  private readonly subscribed: WebSocket[] = [];
  private listeners = new Set<(msg: ServerToUiMessage) => void>();
  /** When the last timeline change arrived, to tell when every agent has gone quiet. */
  lastChange = Date.now();

  private constructor(control: WebSocket) {
    this.control = control;
    this.listen(control);
  }

  static async connect(): Promise<Ui> {
    return new Ui(await open());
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

  /** Launch `agentId` in the work dir and subscribe to its session; resolves with its id. */
  async launch(agentId: string): Promise<string> {
    const requestId = Math.random().toString(36).slice(2);
    const launched = this.next((msg) => {
      if (msg.type === "launch.failed" && msg.requestId === requestId) {
        throw new Error(`Launching ${agentId} failed: ${msg.error}`);
      }
      return msg.type === "session.launched" && msg.requestId === requestId
        ? msg.sessionId
        : undefined;
    }, 30_000);
    this.send({ type: "session.launch", requestId, agentId, cwd: workDir });
    const sessionId = await launched;
    const ws = await open();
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

function configValue(ui: Ui, sessionId: string, configId: string): string | undefined {
  return ui.sessions.get(sessionId)?.configOptions.find((o) => o.id === configId)?.currentValue;
}

interface Scenario {
  name: string;
  /** How many guests the host invites: one (`reviewer`) or two (`reviewer` and `tester`). */
  guests: 1 | 2;
  /** What the user types in the host's chat, in order, given the guests' names. */
  prompts: (guests: string[]) => string[];
}

const scenarios: Scenario[] = [
  // The guest's reply needs no answer, so the agents must not keep answering each other.
  { name: "greeting", guests: 1, prompts: ([g]) => [`Say hi to @${g}.`] },
  { name: "relay", guests: 1, prompts: ([g]) => [`Ask @${g} to tell a short joke.`] },
  {
    name: "direct",
    guests: 1,
    prompts: ([g]) => [`@${g} What is the capital of Finland? Answer with one sentence.`],
  },
  {
    // The host gets the first exchange as context only, then must use it.
    name: "context",
    guests: 1,
    prompts: ([g]) => [
      `@${g} Name one common cause of flaky tests, in one sentence.`,
      `What did @${g} say? Suggest one fix in one sentence.`,
    ],
  },
  {
    name: "fanout",
    guests: 2,
    prompts: ([a, b]) => [
      `Ask @${a} and @${b} for one name idea each for a cat, then pick the better one.`,
    ],
  },
];

/** Name session `id` `title` and switch it to the chosen model and effort. */
async function setUp(ui: Ui, id: string, title: string): Promise<void> {
  ui.send({ type: "session.rename", sessionId: id, title });
  const model = ui.sessions
    .get(id)
    ?.configOptions.find((o) => o.category === "model" || o.id === "model");
  const choice = model?.options.find((o) =>
    `${o.name} ${o.value}`.toLowerCase().includes(String(opts.model).toLowerCase()),
  );
  if (!model || !choice) {
    const names = model?.options.map((o) => `${o.name} (${o.value})`).join(", ") ?? "none";
    throw new Error(`No model matching "${opts.model}" for ${id}. Models: ${names}`);
  }
  ui.send({ type: "config.set", sessionId: id, configId: model.id, value: choice.value });
  await ui.until(
    () => configValue(ui, id, model.id) === choice.value,
    30_000,
    `model ${choice.name}`,
  );
  // The model's own reasoning levels arrive with it; agents without one keep their default.
  const effort = ui.sessions
    .get(id)
    ?.configOptions.find((o) => o.category === "thought_level" || /effort|reasoning/i.test(o.id));
  const level = effort?.options.find(
    (o) => o.value === opts.effort || o.name.toLowerCase() === opts.effort,
  );
  if (effort && level) {
    ui.send({ type: "config.set", sessionId: id, configId: effort.id, value: level.value });
  }
  await ui.until(() => ui.sessions.get(id)?.title === title, 10_000, "the rename");
}

function transcript(title: string, sessionId: string, items: TimelineItem[]): string {
  const lines = [`### ${title}`];
  for (const item of items) {
    if (item.kind === "user_message") {
      const via = item.fromSession
        ? ` (via @${item.fromSession.name ?? item.fromSession.title})`
        : "";
      lines.push(`- user${via}: ${item.text}`);
    } else if (item.kind === "agent_message") {
      const from = item.from?.sessionId === sessionId ? "self" : (item.from?.name ?? "self");
      const to = item.from?.to ? ` → ${item.from.to}` : "";
      lines.push(`- ${from}${to}: ${item.text.trim()}`);
    } else if (item.kind === "agent_thought") {
      lines.push(`- (thinking) ${item.text.trim().replace(/\s+/g, " ")}`);
    } else if (item.kind === "tool_call") {
      lines.push(`- tool ${item.toolCall.title} (${item.toolCall.status})`);
    } else if (item.kind === "notice") {
      lines.push(`- notice: ${item.message}`);
    }
  }
  return lines.join("\n");
}

/** The prompt text the agents get, rendered with example names (each run uses its own). */
const prompts = [
  "A guest's intro (once per conversation, then a join frame per member):",
  "",
  groupChatIntro("reviewer"),
  "",
  memberJoin(tools, "@coder", "8a1bbb12", true),
  "",
  "Each team message or forwarded user prompt:",
  "",
  teamMessage(
    tools,
    formatPost({
      from: "user",
      sessionId: "8a1bbb12",
      to: "@reviewer",
      body: "What is the capital of Finland?",
    }),
    "user",
    "8a1bbb12",
  ),
  "",
  "Appended to the send_message result:",
  "",
  sentMessageNote(),
].join("\n");
console.log(`${prompts}\n`);

let failed = false;
const report: string[] = [
  `# Team chat eval: ${hostAgent} + ${guestAgent}, model ~ ${opts.model}, tools ${tools}`,
  "",
  "## Prompts",
  "",
  prompts,
  "",
];
const ui = await Ui.connect();
try {
  const selected = scenarios.filter((s) => !opts.only || s.name === opts.only);
  if (selected.length === 0) throw new Error(`No scenario "${opts.only}"`);
  for (const scenario of selected) {
    // Fresh sessions per scenario, so one scenario's conversation does not steer the next.
    const host = await ui.launch(hostAgent);
    const hostName = `coder-${scenario.name}`;
    const guestNames = ["reviewer", "tester"]
      .slice(0, scenario.guests)
      .map((n) => `${n}-${scenario.name}`);
    const guests: string[] = [];
    for (const _ of guestNames) guests.push(await ui.launch(guestAgent));
    const members: Array<[string, string]> = [
      [host, hostName],
      ...guests.map((id, i): [string, string] => [id, guestNames[i]]),
    ];
    for (const [id, title] of members) await setUp(ui, id, title);
    for (const [i, guest] of guests.entries()) {
      ui.send({ type: "prompt.send", sessionId: host, text: `/invite @${guestNames[i]}` });
      await ui.until(
        () => (ui.sessions.get(host)?.guests ?? []).some((g) => g.sessionId === guest),
        10_000,
        "the invite",
      );
    }
    const ids = members.map(([id]) => id);
    console.log(`\n▶ ${scenario.name}: ${members.map(([, n]) => `@${n}`).join(", ")} are ready`);
    const prompts = scenario.prompts(guestNames);
    for (const prompt of prompts) {
      console.log(`  user: ${prompt}`);
      ui.send({ type: "prompt.send", sessionId: host, text: prompt });
      await ui.until(
        () => ids.some((id) => ui.sessions.get(id)?.status !== "idle"),
        30_000,
        "a turn to start",
      );
      await ui.settle(ids);
    }

    report.push(`## ${scenario.name}`, "", ...prompts.map((p) => `Prompt: ${p}`), "");
    const transcripts = members.map(([id, name]) =>
      transcript(`@${name}`, id, ui.sessions.get(id)?.items ?? []),
    );
    console.log(`\n${transcripts.join("\n\n")}`);
    report.push(...transcripts.flatMap((t) => [t, ""]));
    for (const id of ids) ui.send({ type: "session.terminate", sessionId: id });
  }
} catch (err) {
  failed = true;
  console.error(err instanceof Error ? err.message : err);
  report.push(`Error: ${err instanceof Error ? err.message : String(err)}`);
} finally {
  ui.close();
  mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `${new Date().toISOString().replace(/[:.]/g, "-")}.md`);
  writeFileSync(file, `${report.join("\n")}\n`);
  console.log(`\nTranscript: ${path.relative(root, file)}`);
  // Give the agents a moment to exit before the server goes away.
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await server.close();
  rmSync(runDir, { recursive: true, force: true });
  rmSync(workDir, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}
