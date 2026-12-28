/**
 * Talks to an agent over raw ACP, without BotDepot, to learn how it behaves. It logs every JSON-RPC
 * message in both directions. See `docs/acp-probing.md`.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

export interface AcpOptions {
  /** The session's directory, by default a new empty one. A remote path when the command is `ssh`. */
  cwd?: string;
  /** Sent with `initialize`, by default none. */
  clientCapabilities?: object;
  /** More params of `session/new`, such as `mcpServers`. */
  newSession?: object;
  /** Values to set after `session/new`, such as `{ model: "haiku" }`. */
  config?: Record<string, string>;
  /** The option kind to answer permission requests with, or `cancel`. */
  permission?: "allow_once" | "allow_always" | "reject_once" | "reject_always" | "cancel";
  /** Adds the MCP server `probe` with the tool `echo {text}`. */
  echoMcp?: boolean;
  /** How long to wait for one answer, by default 5 minutes. */
  timeoutMs?: number;
}

interface Message {
  jsonrpc: "2.0";
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: unknown;
}

/** One line of the log. */
export interface LogEntry {
  /** Milliseconds since the start. */
  t: number;
  /** To the agent, from it, or neither: its stderr and its exit. */
  dir: "->" | "<-" | "--";
  msg: unknown;
}

/** What a method answered. */
export type Answer = Pick<Message, "result" | "error">;

/**
 * Starts the agent `command`, a program and its arguments, and opens a session. It prints a line for
 * each update. Create it with `await using`, which stops the agent.
 */
export async function acp(command: string[], options: AcpOptions = {}): Promise<AcpAgent> {
  const agent = new AcpAgent(command, options);
  try {
    await agent.open(options);
    return agent;
  } catch (error) {
    await agent[Symbol.asyncDispose]();
    throw error;
  }
}

export class AcpAgent {
  /** Every message so far. */
  readonly log: LogEntry[] = [];
  /** The same as JSON lines. */
  readonly logFile: string;
  sessionId = "";
  private readonly cwd: string;
  private readonly child: ChildProcess;
  private readonly permission: string;
  private readonly timeoutMs: number;
  private readonly startedAt = Date.now();
  private readonly pending = new Map<
    number,
    { resolve: (msg: Message) => void; reject: (error: Error) => void }
  >();
  private nextId = 1;

  constructor([program = "", ...args]: string[], options: AcpOptions) {
    const { cwd, permission = "allow_once", timeoutMs = 300_000 } = options;
    const folder = mkdtempSync(path.join(os.tmpdir(), "botdepot-acp-"));
    this.logFile = path.join(folder, "acp.jsonl");
    writeFileSync(this.logFile, "");
    this.cwd = cwd ?? folder;
    this.permission = permission;
    this.timeoutMs = timeoutMs;
    this.child = spawn(program, args, { cwd: folder, stdio: ["pipe", "pipe", "pipe"] });
    this.child.stderr?.on("data", (data: Buffer) => this.note("--", { stderr: data.toString() }));
    this.child.on("error", (error) => this.fail(error));
    this.child.on("exit", (code, signal) => {
      this.note("--", { exit: code, signal });
      this.fail(new Error(`The agent exited: ${code ?? signal}. Log: ${this.logFile}`));
    });
    // Its end is reported by "exit".
    this.child.stdin?.on("error", () => {});
    if (this.child.stdout)
      createInterface({ input: this.child.stdout }).on("line", (line) => this.receive(line));
  }

  /** `initialize`, `session/new`, and the `config`. `acp` calls it. */
  async open(options: AcpOptions): Promise<void> {
    const { clientCapabilities = {}, newSession = {}, config = {}, echoMcp } = options;
    console.log(`log: ${this.logFile}\ncwd: ${this.cwd}`);
    const init = await this.request("initialize", {
      protocolVersion: 1,
      clientCapabilities,
      clientInfo: { name: "acp-probe", version: "0" },
    });
    console.log(`[initialize] ${JSON.stringify(init.result ?? init.error)}`);
    const echo = {
      name: "probe",
      command: process.execPath,
      args: [path.resolve(import.meta.dirname, "acp", "echo-mcp.ts")],
      env: [],
    };
    const { result, error } = await this.request("session/new", {
      cwd: this.cwd,
      mcpServers: echoMcp ? [echo] : [],
      ...newSession,
    });
    if (error) throw new Error(`session/new: ${JSON.stringify(error)}`);
    this.sessionId = result?.sessionId as string;
    console.log(`[session/new] ${this.sessionId}`);
    for (const [configId, value] of Object.entries(config)) {
      const set = await this.request("session/set_config_option", { configId, value });
      console.log(`[set ${configId}=${value}] ${set.error ? JSON.stringify(set.error) : "ok"}`);
    }
  }

  /** Sends a prompt, text or raw content blocks, and waits for the end of the turn. */
  async prompt(what: string | object[]): Promise<Answer> {
    const prompt = typeof what === "string" ? [{ type: "text", text: what }] : what;
    const answer = await this.request("session/prompt", { prompt });
    console.log(`\n[session/prompt] ${JSON.stringify(answer.result ?? answer.error)}`);
    return answer;
  }

  /** Calls any method. Fills in the `sessionId` once there is one. */
  request(method: string, params: object = {}): Promise<Answer> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => this.pending.get(id)?.reject(new Error(`${method} timed out. Log: ${this.logFile}`)),
        this.timeoutMs,
      );
      const settle = () => {
        clearTimeout(timer);
        this.pending.delete(id);
      };
      this.pending.set(id, {
        resolve: (msg) => {
          settle();
          resolve(msg);
        },
        reject: (error) => {
          settle();
          reject(error);
        },
      });
      this.send({ id, method, params: this.withSession(params) });
    });
  }

  /** Sends a notification, such as `session/cancel`. */
  notify(method: string, params: object = {}): void {
    this.send({ method, params: this.withSession(params) });
  }

  /** Stops the agent. A request that still waits fails. */
  async [Symbol.asyncDispose](): Promise<void> {
    this.child.removeAllListeners("exit");
    this.fail(new Error("The agent was stopped"));
    const { child } = this;
    if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill();
    const force = setTimeout(() => child.kill("SIGKILL"), 5000);
    await exited;
    clearTimeout(force);
  }

  private withSession(params: object): Record<string, unknown> {
    return { ...(this.sessionId && { sessionId: this.sessionId }), ...params };
  }

  private send(msg: Omit<Message, "jsonrpc">): void {
    const full = { jsonrpc: "2.0", ...msg };
    this.note("->", full);
    this.child.stdin?.write(`${JSON.stringify(full)}\n`);
  }

  private note(dir: LogEntry["dir"], msg: unknown): void {
    const entry = { t: Date.now() - this.startedAt, dir, msg };
    this.log.push(entry);
    appendFileSync(this.logFile, `${JSON.stringify(entry)}\n`);
  }

  private fail(error: Error): void {
    for (const { reject } of [...this.pending.values()]) reject(error);
  }

  private receive(line: string): void {
    let msg: Message;
    try {
      msg = JSON.parse(line) as Message;
    } catch {
      this.note("--", { stdout: line });
      return;
    }
    this.note("<-", msg);
    if (msg.method && msg.id !== undefined) this.answer(msg);
    else if (msg.method === "session/update") printUpdate(msg.params?.update as Update);
    else if (msg.method) console.log(`\n[${msg.method}]`);
    else if (typeof msg.id === "number") this.pending.get(msg.id)?.resolve(msg);
  }

  /** Answers a request of the agent. */
  private answer({ id, method, params = {} }: Message): void {
    if (method === "session/request_permission") {
      const options = (params.options ?? []) as { optionId: string; kind?: string }[];
      const toolCall = params.toolCall as { title?: string } | undefined;
      const pick = options.find((o) => o.kind === this.permission);
      console.log(
        `\n[permission] ${JSON.stringify(toolCall?.title)} -> ${pick?.optionId ?? "cancelled"}`,
      );
      const outcome = pick
        ? { outcome: "selected", optionId: pick.optionId }
        : { outcome: "cancelled" };
      this.send({ id, result: { outcome } });
    } else if (method === "elicitation/create") this.send({ id, result: { action: "cancel" } });
    // No `fs` or `terminal` is offered unless `clientCapabilities` says so; refuse the rest.
    else this.send({ id, error: { code: -32601, message: `${method} not supported` } });
  }
}

type Update = Record<string, unknown> & { sessionUpdate: string };

/** One short line, so that a turn can be read without the log. A message prints as its text. */
function printUpdate(update: Update): void {
  const { sessionUpdate: kind } = update;
  if (kind === "agent_message_chunk" || kind === "agent_thought_chunk") {
    const text = (update.content as { text?: string } | undefined)?.text ?? "";
    if (kind === "agent_message_chunk") process.stdout.write(text);
    return;
  }
  const { title, status, kind: toolKind, toolCallId } = update as Record<string, string>;
  const extra = kind.startsWith("tool_call")
    ? ` ${toolCallId} ${toolKind ?? ""} ${status ?? ""} ${title ? JSON.stringify(title) : ""}`
    : "";
  console.log(`\n[${kind}]${extra}`);
}
