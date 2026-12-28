/**
 * The mock ACP agent over stdio, for browser tests and trying the UI by hand. It runs the fixed
 * turn plans of `turn-plans.ts`; long turns wait for a steer or Stop instead of a timer. `HELP`
 * (`--help`) lists the flags.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { parseArgs } from "node:util";
import * as acp from "@agentclientprotocol/sdk/unstable";
import {
  type MockSpeed,
  type MockStep,
  type MockToolCall,
  mockCommands,
  mockSpeeds,
  planTurn,
  speedDelays,
  streamChunks,
} from "./turn-plans.ts";

const steerMethods = ["steering", "steer", "prompt", "none"] as const;
const restoreMethods = ["resume", "load", "none"] as const;

/** The flags, printed by `--help`. */
const HELP = `Usage: node tests/mock-agent/mock-agent.ts [flags]

The mock ACP agent over stdio. Run it under botdepot attach:
  pnpm attach -- node tests/mock-agent/mock-agent.ts [flags]

Behavior flags set what the mock does, and its initialize response advertises
that. --set then changes what it advertises.

  --steer steering|steer|prompt|none   How a message reaches a running turn (default: steering)
      steering  handle _session/steering and advertise _meta.steering
      steer     handle _session/steer (not advertised)
      prompt    fold a second session/prompt into the running turn (not advertised)
      none      run a second prompt after the running turn
  --restore resume|load|none           Handle and advertise session/resume or session/load
                                       (default: resume)
  --set <path>=<value>                 Set a field of the initialize response by a dotted path
                                       from its root. The value is JSON, or a plain string when
                                       it is not JSON; null removes the field. Repeatable.
  --hang-init                          Never answer initialize (the session stays connecting)
  --fail-init                          Refuse initialize (the session goes to error)
  --steps <file>                       When <file> exists at a prompt, play the steps in it: a JSON
                                       list of MockStep (turn-plans.ts), or null for the prompt's
                                       own. It is removed when the turn ends or waits for the user.
  --help                               Show this help

Example:
  --steer steer --set 'agentCapabilities._meta.kiro={}'

Type /help in a session for the mock's commands.
`;

const { values: flags } = parseArgs({
  options: {
    help: { type: "boolean", default: false },
    steer: { type: "string", default: "steering" },
    restore: { type: "string", default: "resume" },
    set: { type: "string", multiple: true, default: [] },
    "hang-init": { type: "boolean", default: false },
    "fail-init": { type: "boolean", default: false },
    steps: { type: "string" },
  },
});
if (flags.help) {
  process.stdout.write(HELP);
  process.exit(0);
}
const steer = oneOf(steerMethods, flags.steer, "--steer");
const restore = oneOf(restoreMethods, flags.restore, "--restore");

function oneOf<T extends string>(allowed: readonly T[], value: string, flag: string): T {
  if (!allowed.includes(value as T)) {
    throw new Error(`Unknown ${flag} ${value}; use ${allowed.join(", ")}`);
  }
  return value as T;
}

/** Apply one `--set path=value` to `target`. */
function setField(target: Record<string, unknown>, assignment: string): void {
  const eq = assignment.indexOf("=");
  if (eq <= 0) throw new Error(`--set ${assignment}: use <path>=<value>`);
  const keys = assignment.slice(0, eq).split(".");
  const raw = assignment.slice(eq + 1);
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    value = raw;
  }
  const last = keys.pop() as string;
  let node = target;
  for (const key of keys) {
    const child = node[key];
    if (typeof child !== "object" || child === null) node[key] = {};
    node = node[key] as Record<string, unknown>;
  }
  if (value === null) delete node[last];
  else node[last] = value;
}

interface MockSteer {
  id: string;
  text: string;
}

/** A running turn: steers waiting to be answered, and a way to wake a step that waits. */
interface Turn {
  steers: MockSteer[];
  cancelled: boolean;
  wake?: () => void;
  ended: Promise<void>;
}

interface MockSession {
  speed: MockSpeed;
  mode: string;
  /** A model setting (`thought_level`); it changes nothing in the turn plans. */
  effort: string;
  /** A session setting with no category; it changes nothing in the turn plans. */
  approval: string;
  turn?: Turn;
  /** With `--steer steer`, a steer sent while idle waits for the next turn. */
  pendingSteers: MockSteer[];
  /** This process has run a turn in the session, so the client holds an entity to anchor to. */
  answered?: boolean;
}

const sessions = new Map<string, MockSession>();
const closed = new Set<string>();
/** The client declared `session.cursors`, so each prompt announces a cursor `session/fork` takes. */
let clientCursors = false;

/** Per-session turn counts kept on disk, so a restarted agent can reopen a session. */
const conversationsDir = path.join(os.tmpdir(), "botdepot-mock-agent");

function conversationFile(sessionId: string): string {
  return path.join(conversationsDir, `${sessionId.replace(/[^\w-]/g, "")}.json`);
}

function readTurns(sessionId: string): number | undefined {
  try {
    return (JSON.parse(readFileSync(conversationFile(sessionId), "utf8")) as { turns: number })
      .turns;
  } catch {
    return undefined;
  }
}

function writeTurns(sessionId: string, turns: number): void {
  mkdirSync(conversationsDir, { recursive: true });
  writeFileSync(conversationFile(sessionId), JSON.stringify({ turns }));
}

function session(sessionId: string): MockSession {
  let s = sessions.get(sessionId);
  if (!s) {
    s = { ...defaultSettings, pendingSteers: [] };
    sessions.set(sessionId, s);
  }
  return s;
}

const defaultSettings = {
  speed: "instant",
  mode: "default",
  effort: "medium",
  approval: "ask",
} as const satisfies Partial<MockSession>;

function configOptions(s: MockSession): acp.SessionConfigOption[] {
  return [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: s.speed,
      options: mockSpeeds,
    },
    {
      id: "mode",
      name: "Mode",
      category: "mode",
      type: "select",
      currentValue: s.mode,
      options: [
        { value: "default", name: "Default", description: "Answer and run tools" },
        { value: "plan", name: "Plan", description: "Plan without making changes" },
      ],
    },
    {
      id: "effort",
      name: "Effort",
      category: "thought_level",
      type: "select",
      currentValue: s.effort,
      options: [
        { value: "low", name: "Low", description: "Answer quickly" },
        { value: "medium", name: "Medium", description: "Balance speed and depth" },
        { value: "high", name: "High", description: "Think longer before answering" },
      ],
    },
    {
      id: "approval",
      name: "Approve tools",
      type: "select",
      currentValue: s.approval,
      options: [
        { value: "ask", name: "Ask", description: "Ask before each tool call" },
        { value: "allow", name: "Allow", description: "Run tool calls without asking" },
      ],
    },
  ];
}

function textOf(prompt: acp.ContentBlock[]): string {
  return prompt
    .map((block) => {
      if (block.type === "text") return block.text;
      if (block.type === "image") return `[image:${block.mimeType}]`;
      if (block.type === "resource") {
        const kind = "text" in block.resource ? "text" : "blob";
        return `[resource:${block.resource.mimeType ?? "unknown"}:${kind}]`;
      }
      return "";
    })
    .filter(Boolean)
    .join("\n")
    .trim();
}

/** Wait `ms`, or until a steer or cancel wakes the turn. `Infinity` waits only for a wake. */
function pause(turn: Turn, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = Number.isFinite(ms) ? setTimeout(done, ms) : undefined;
    turn.wake = done;
    function done() {
      clearTimeout(timer);
      if (turn.wake === done) turn.wake = undefined;
      resolve();
    }
  });
}

function addSteer(turn: Turn, text: string, id: string = randomUUID()): string {
  turn.steers.push({ id, text });
  turn.wake?.();
  return id;
}

/** What the behavior flags advertise, then the `--set` changes. */
function initializeResponse(): acp.InitializeResponse {
  const response: acp.InitializeResponse = {
    protocolVersion: acp.PROTOCOL_VERSION,
    agentInfo: { name: "Mock Agent", version: "0.1.0" },
    agentCapabilities: {
      loadSession: restore === "load",
      promptCapabilities: { image: true, embeddedContext: true },
      sessionCapabilities:
        restore === "resume" ? { close: {}, fork: {}, resume: {} } : { close: {}, fork: {} },
    },
    ...(steer === "steering" ? { _meta: { steering: { supported: true } } } : {}),
  };
  for (const assignment of flags.set) {
    setField(response as unknown as Record<string, unknown>, assignment);
  }
  return response;
}

function announceCommands(client: acp.AgentContext, sessionId: string): void {
  setTimeout(() => {
    void client.notify(acp.methods.client.session.update, {
      sessionId,
      update: {
        sessionUpdate: "available_commands_update",
        availableCommands: mockCommands.map((c) => ({
          name: c.name,
          description: c.description,
          ...(c.inputHint ? { input: { hint: c.inputHint } } : {}),
        })),
      },
    });
  }, 20);
}

const app = acp
  .agent({ name: "botdepot-mock-agent" })
  .onRequest(acp.methods.agent.initialize, ({ params }) => {
    clientCursors = Boolean(params.clientCapabilities?.session?.cursors);
    if (flags["hang-init"]) return new Promise<acp.InitializeResponse>(() => {});
    if (flags["fail-init"]) {
      throw acp.RequestError.internalError(
        undefined,
        "the mock agent refused to start (--fail-init)",
      );
    }
    return initializeResponse();
  })
  .onRequest(acp.methods.agent.session.new, ({ client }) => {
    const sessionId = randomUUID();
    writeTurns(sessionId, 0);
    announceCommands(client, sessionId);
    return { sessionId, configOptions: configOptions(session(sessionId)) };
  })
  .onRequest(acp.methods.agent.session.resume, ({ params, client }) => {
    if (restore !== "resume") throw acp.RequestError.methodNotFound("session/resume");
    if (readTurns(params.sessionId) === undefined) {
      throw acp.RequestError.sessionNotFound(params.sessionId);
    }
    // Reopening a closed session makes it live again, as Resume after `/clear` needs.
    closed.delete(params.sessionId);
    announceCommands(client, params.sessionId);
    return { configOptions: configOptions(session(params.sessionId)) };
  })
  .onRequest(acp.methods.agent.session.load, ({ params, client }) => {
    if (restore !== "load") throw acp.RequestError.methodNotFound("session/load");
    if (readTurns(params.sessionId) === undefined) {
      throw acp.RequestError.sessionNotFound(params.sessionId);
    }
    // Reopening a closed session makes it live again, as Resume after `/clear` needs.
    closed.delete(params.sessionId);
    announceCommands(client, params.sessionId);
    return { configOptions: configOptions(session(params.sessionId)) };
  })
  .onRequest(acp.methods.agent.session.fork, ({ params, client }) => {
    // Cursor `before:N` sits before turn N, so the fork holds the N - 1 turns before it.
    const turns = readTurns(params.sessionId);
    const match = /^before:(\d+)$/.exec(params.cursorId ?? "");
    if (turns === undefined) throw acp.RequestError.sessionNotFound(params.sessionId);
    if (params.cursorId && (!match || Number(match[1]) > turns)) {
      throw acp.RequestError.invalidParams(undefined, `unknown cursor ${params.cursorId}`);
    }
    const sessionId = randomUUID();
    writeTurns(sessionId, match ? Number(match[1]) - 1 : turns);
    const source = session(params.sessionId);
    sessions.set(sessionId, {
      speed: source.speed,
      mode: source.mode,
      effort: source.effort,
      approval: source.approval,
      pendingSteers: [],
    });
    announceCommands(client, sessionId);
    return { sessionId, configOptions: configOptions(session(sessionId)) };
  })
  .onRequest(acp.methods.agent.session.close, ({ params }) => {
    closed.add(params.sessionId);
    return {};
  })
  .onRequest(acp.methods.agent.session.setConfigOption, ({ params }) => {
    const s = session(params.sessionId);
    if (params.configId === "model") s.speed = String(params.value) as MockSpeed;
    if (params.configId === "mode") s.mode = String(params.value);
    if (params.configId === "effort") s.effort = String(params.value);
    if (params.configId === "approval") s.approval = String(params.value);
    return { configOptions: configOptions(s) };
  })
  .onNotification(acp.methods.agent.session.cancel, ({ params, client }) => {
    const turn = sessions.get(params.sessionId)?.turn;
    if (!turn) return;
    turn.cancelled = true;
    const dropped = turn.steers.splice(0);
    if (steer === "steer" && dropped.length > 0) {
      void client.notify(acp.methods.client.session.update, {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: "session_info_update",
          _meta: { kiro: { kind: "steering_cleared", messageIds: dropped.map((s) => s.id) } },
        },
      });
    }
    turn.wake?.();
  })
  .onRequest(acp.methods.agent.session.prompt, async ({ params, client }) => {
    const { sessionId } = params;
    if (closed.has(sessionId)) throw acp.RequestError.sessionNotFound(sessionId);
    const s = session(sessionId);
    const text = textOf(params.prompt);
    if (s.turn && steer === "prompt") {
      // A second prompt joins the running turn and is answered when that turn ends.
      const running = s.turn;
      addSteer(running, text);
      await running.ended;
      return { stopReason: "end_turn" };
    }
    // Otherwise a second prompt runs after the running turn.
    while (s.turn) await s.turn.ended;
    return runTurn(sessionId, s, text, client);
  });

if (steer === "steering") {
  app.onRequest(
    "_session/steering",
    (params) => params as { sessionId: string; prompt: acp.ContentBlock[] },
    ({ params }) => {
      const turn = sessions.get(params.sessionId)?.turn;
      if (!turn) return { outcome: "promptRequired", reason: "noRunningTurn" };
      addSteer(turn, textOf(params.prompt));
      return { outcome: "injected" };
    },
  );
}
if (steer === "steer") {
  app.onRequest(
    "_session/steer",
    (params) => params as { sessionId: string; message: string; messageId?: string },
    ({ params, client }) => {
      const s = session(params.sessionId);
      // Like Kiro (§8), report the id with a `steer-` prefix.
      const messageId = `steer-${params.messageId ?? randomUUID()}`;
      if (s.turn) addSteer(s.turn, params.message, messageId);
      else s.pendingSteers.push({ id: messageId, text: params.message });
      void client.notify(acp.methods.client.session.update, {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: "session_info_update",
          _meta: { kiro: { kind: "steering_queued", messageId, content: params.message } },
        },
      });
      return { queued: true, messageId };
    },
  );
}

/**
 * The steps in the `--steps` file when there is one, undefined when the prompt's own apply, and
 * `done`, which removes the file: it tells who wrote it that the turn has ended or waits. A turn
 * removes only its own file, since the next one can be there before it ends.
 */
function givenSteps(): { steps?: MockStep[]; done: () => void } {
  const file = flags.steps;
  if (!file || !existsSync(file)) return { done: () => {} };
  const steps = (JSON.parse(readFileSync(file, "utf8")) as MockStep[] | null) ?? undefined;
  let removed = false;
  return {
    steps,
    done: () => {
      if (!removed) rmSync(file, { force: true });
      removed = true;
    },
  };
}

/** The steps that wait for the user, or never return. */
const waitingSteps: ReadonlySet<MockStep["type"]> = new Set([
  "permission",
  "elicit",
  "await-steer",
  "tick-until-cancel",
  "exit",
]);

async function runTurn(
  sessionId: string,
  s: MockSession,
  text: string,
  client: acp.AgentContext,
): Promise<acp.PromptResponse> {
  const number = (readTurns(sessionId) ?? 0) + 1;
  writeTurns(sessionId, number);
  let end = () => {};
  const turn: Turn = {
    steers: s.pendingSteers.splice(0),
    cancelled: false,
    ended: new Promise((resolve) => {
      end = resolve;
    }),
  };
  s.turn = turn;
  const run = new TurnRunner(sessionId, s, turn, client);
  // Like Claude Code: ACP v1 does not echo the prompt, so its cursor lies after the entity before
  // it. The first prompt of a session or a fork has nothing before it here and gets none.
  if (clientCursors && s.answered) {
    await client.notify(acp.methods.client.session.update, {
      sessionId,
      update: {
        sessionUpdate: "cursor_update",
        cursorId: `before:${number}`,
        anchor: {
          type: "agent_message",
          messageId: `${sessionId}:${number - 1}`,
          position: "after",
        },
        capabilities: { fork: {} },
      },
    });
  }
  s.answered = true;
  const given = givenSteps();
  try {
    for (const step of given.steps ?? planTurn(text, number, s.speed)) {
      if (turn.cancelled) return { stopReason: "cancelled" };
      if (waitingSteps.has(step.type)) given.done();
      await run.step(step);
      await run.answerSteers();
    }
    return { stopReason: turn.cancelled ? "cancelled" : "end_turn" };
  } finally {
    given.done();
    s.turn = undefined;
    end();
  }
}

/** Plays one turn's steps as ACP updates. */
class TurnRunner {
  private readonly sessionId: string;
  private readonly s: MockSession;
  private readonly turn: Turn;
  private readonly client: acp.AgentContext;

  constructor(sessionId: string, s: MockSession, turn: Turn, client: acp.AgentContext) {
    this.sessionId = sessionId;
    this.s = s;
    this.turn = turn;
    this.client = client;
  }

  private get delays() {
    return speedDelays[this.s.speed];
  }

  private update(update: acp.SessionUpdate): Promise<void> {
    return this.client.notify(acp.methods.client.session.update, {
      sessionId: this.sessionId,
      update,
    });
  }

  private async message(text: string): Promise<void> {
    for (const chunk of streamChunks(text, this.s.speed)) {
      if (this.turn.cancelled) return;
      await this.update({
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: chunk.text },
      });
      if (chunk.pauseMs > 0) await pause(this.turn, chunk.pauseMs);
    }
  }

  /**
   * Answer each waiting steer with its own message. The short pause lets BotDepot add the steered
   * message to the timeline first, so the answer appears below it.
   */
  async answerSteers(): Promise<void> {
    if (this.turn.steers.length === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
    if (this.turn.cancelled) return;
    for (const entry of this.turn.steers.splice(0)) {
      if (steer === "steer") {
        await this.update({
          sessionUpdate: "session_info_update",
          _meta: { kiro: { kind: "steering_injected", messageId: entry.id, content: entry.text } },
        });
      }
      await this.message(`Steered: **${entry.text}**\n\n`);
    }
  }

  async step(step: MockStep): Promise<void> {
    switch (step.type) {
      case "title":
        await this.update({ sessionUpdate: "session_info_update", title: step.title });
        return;
      case "thought":
        await this.update({
          sessionUpdate: "agent_thought_chunk",
          content: { type: "text", text: step.text },
        });
        return;
      case "message":
        await this.message(step.text);
        return;
      case "tool":
        await this.tool(step.call);
        return;
      case "permission":
        await this.permission(step);
        return;
      case "elicit":
        await this.elicit(step);
        return;
      case "plan":
        await this.plan(step.entries);
        return;
      case "compaction": {
        const id = `compaction-${Date.now()}`;
        for (const line of step.summary.split(/(?<=\n)/)) {
          await this.update({
            sessionUpdate: "compaction_summary_chunk",
            compactionId: id,
            content: { type: "text", text: line },
          });
        }
        for (let i = 0; i < 2; i++) {
          await this.update({
            sessionUpdate: "compaction_update",
            compactionId: id,
            status: "completed",
          });
        }
        return;
      }
      case "usage":
        await this.update({
          sessionUpdate: "usage_update",
          used: step.used,
          size: step.size,
          cost: { amount: step.costUsd, currency: "USD" },
        });
        return;
      case "await-steer":
        while (this.turn.steers.length === 0 && !this.turn.cancelled) {
          await pause(this.turn, Number.POSITIVE_INFINITY);
        }
        return;
      case "tick-until-cancel":
        for (let n = 1; !this.turn.cancelled; n++) {
          await this.message(`Tick ${n}.\n\n`);
          await this.answerSteers();
          if (!this.turn.cancelled) await pause(this.turn, this.delays.tick);
        }
        return;
      case "exit":
        setTimeout(() => process.exit(0), 50);
        await new Promise(() => {});
        return;
      case "fail":
        throw acp.RequestError.internalError(undefined, step.message);
    }
  }

  private async tool(call: MockToolCall): Promise<void> {
    const toolCallId = `call-${randomUUID().slice(0, 6)}`;
    await this.update({
      sessionUpdate: "tool_call",
      toolCallId,
      title: call.title,
      kind: call.kind,
      status: "in_progress",
      rawInput: call.rawInput,
      ...(call.locations ? { locations: call.locations } : {}),
    });
    if (this.delays.step > 0) await pause(this.turn, this.delays.step);
    const content: acp.ToolCallContent[] = [];
    if (call.diff) content.push({ type: "diff", ...call.diff });
    if (call.output)
      content.push({ type: "content", content: { type: "text", text: call.output } });
    await this.update({
      sessionUpdate: "tool_call_update",
      toolCallId,
      status: call.status,
      ...(content.length > 0 ? { content } : {}),
      ...(call.rawOutput ? { rawOutput: call.rawOutput } : {}),
    });
  }

  private async permission(step: Extract<MockStep, { type: "permission" }>): Promise<void> {
    const options: acp.PermissionOption[] = [
      { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
      ...(step.allowAlways
        ? [{ optionId: "allow_always", name: "Allow always", kind: "allow_always" as const }]
        : []),
      { optionId: "reject_once", name: "Reject", kind: "reject_once" },
    ];
    const res = await this.client.request(acp.methods.client.session.requestPermission, {
      sessionId: this.sessionId,
      toolCall: {
        toolCallId: `perm-${randomUUID().slice(0, 6)}`,
        title: step.title,
        kind: "execute",
        rawInput: { command: step.command },
      },
      options,
    });
    await this.message(`Permission outcome: \`${JSON.stringify(res.outcome)}\`\n\n`);
  }

  private async elicit(step: Extract<MockStep, { type: "elicit" }>): Promise<void> {
    if (step.mode === "url") {
      const elicitationId = `elicit-${randomUUID().slice(0, 6)}`;
      const res = await this.client.request(acp.methods.client.elicitation.create, {
        sessionId: this.sessionId,
        mode: "url",
        elicitationId,
        message: "Open the verification page to continue.",
        url: "https://example.com/verify",
      });
      await this.client.notify(acp.methods.client.elicitation.complete, { elicitationId });
      await this.message(`Elicitation outcome: \`${JSON.stringify(res)}\`\n\n`);
      return;
    }

    const res = await this.client.request(acp.methods.client.elicitation.create, {
      sessionId: this.sessionId,
      mode: "form",
      message: "Choose how to configure the deployment.",
      requestedSchema: {
        type: "object",
        title: "Deployment options",
        properties: {
          service: {
            type: "string",
            title: "Service name",
            description: "Lowercase identifier",
            minLength: 2,
          },
          region: {
            type: "string",
            title: "Region",
            oneOf: [
              { const: "eu-north", title: "EU North", description: "Stockholm" },
              { const: "us-east", title: "US East", description: "Virginia" },
            ],
          },
          features: {
            type: "array",
            title: "Features",
            items: {
              anyOf: [
                { const: "metrics", title: "Metrics" },
                { const: "tracing", title: "Tracing" },
              ],
            },
          },
          replicas: {
            type: "integer",
            title: "Replicas",
            minimum: 1,
            maximum: 10,
            default: 2,
          },
          dryRun: {
            type: "boolean",
            title: "Dry run",
            default: false,
          },
        },
        required: ["service", "region"],
      },
    });
    await this.message(`Elicitation outcome: \`${JSON.stringify(res)}\`\n\n`);
  }

  private async plan(entries: string[]): Promise<void> {
    const status: acp.PlanEntry["status"][] = entries.map(() => "pending");
    const send = () =>
      this.update({
        sessionUpdate: "plan",
        entries: entries.map((content, i) => ({ content, priority: "medium", status: status[i] })),
      });
    await send();
    for (let i = 0; i < entries.length && !this.turn.cancelled; i++) {
      status[i] = "in_progress";
      await send();
      if (this.delays.step > 0) await pause(this.turn, this.delays.step);
      status[i] = "completed";
      await send();
    }
  }
}

const stream = acp.ndJsonStream(
  Writable.toWeb(process.stdout) as WritableStream<Uint8Array>,
  Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>,
);

const conn = app.connect(stream);
await conn.closed;
process.exit(0);
