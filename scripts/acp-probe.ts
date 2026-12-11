/**
 * `pnpm acp-probe`: a minimal raw ACP client for learning how an agent behaves. It starts the agent,
 * runs `initialize` and `session/new`, sends the given steps, answers permission requests, and logs
 * every JSON-RPC message in both directions. See `docs/acp-probing.md`.
 */
import { spawn } from "node:child_process";
import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";

const split = process.argv.indexOf("--");
if (split === -1) {
  console.error(
    "Usage: pnpm acp-probe [options] -- <agent command...>\n" +
      "  --cwd DIR             session cwd (default: new temp dir; use a remote path with ssh)\n" +
      "  --step STEP           repeatable, run in order:\n" +
      "                          prompt:<text>          send session/prompt, wait for its result\n" +
      "                          content:<json array>   session/prompt with raw ContentBlocks\n" +
      "                          call:<method>:<json>   send a request; {sessionId} is filled in\n" +
      "                          cancel:<ms>            send session/cancel after <ms> of the next prompt\n" +
      "                          wait:<ms>              sleep\n" +
      "  --permission KIND     option kind to answer with: allow_once (default), allow_always,\n" +
      "                        reject_once, reject_always, or cancel\n" +
      "  --client-caps JSON    clientCapabilities (default {})\n" +
      "  --new JSON            extra session/new params, e.g. mcpServers\n" +
      "  --echo-mcp            add the stdio MCP server `probe` (scripts/echo-mcp.ts), tool `echo {text}`\n" +
      "  --set ID=VALUE        repeatable: session/set_config_option after session/new (e.g. model)\n" +
      "  --log FILE            JSONL log of every message (default: <temp>/acp.jsonl)\n" +
      "  --linger MS           keep listening after the last step (default 2000)\n" +
      "  --timeout MS          give up on one step after MS (default 300000)",
  );
  process.exit(2);
}

const { values } = parseArgs({
  args: process.argv.slice(2, split),
  options: {
    cwd: { type: "string" },
    step: { type: "string", multiple: true, default: [] },
    permission: { type: "string", default: "allow_once" },
    "client-caps": { type: "string", default: "{}" },
    new: { type: "string", default: "{}" },
    "echo-mcp": { type: "boolean", default: false },
    set: { type: "string", multiple: true, default: [] },
    log: { type: "string" },
    linger: { type: "string", default: "2000" },
    timeout: { type: "string", default: "300000" },
  },
});
const [command, ...args] = process.argv.slice(split + 1);
const tmp = mkdtempSync(path.join(os.tmpdir(), "acp-probe-"));
const cwd = values.cwd ?? tmp;
const logFile = values.log ?? path.join(tmp, "acp.jsonl");
writeFileSync(logFile, "");
const timeoutMs = Number(values.timeout);

type Message = {
  jsonrpc: "2.0";
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: unknown;
};

const t0 = Date.now();
function log(dir: "->" | "<-" | "--", msg: unknown): void {
  appendFileSync(logFile, `${JSON.stringify({ t: Date.now() - t0, dir, msg })}\n`);
}

const agent = spawn(command, args, { cwd: tmp, stdio: ["pipe", "pipe", "pipe"] });
agent.stderr.on("data", (d: Buffer) => log("--", { stderr: d.toString() }));
agent.on("exit", (code, signal) => {
  log("--", { exit: code, signal });
  console.error(`agent exited: ${code ?? signal}`);
  process.exit(code ?? 1);
});

let nextId = 1;
const pending = new Map<number, (m: Message) => void>();
function send(msg: Message): void {
  log("->", msg);
  agent.stdin.write(`${JSON.stringify(msg)}\n`);
}
function request(method: string, params: Record<string, unknown>): Promise<Message> {
  const id = nextId++;
  send({ jsonrpc: "2.0", id, method, params });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${method} timed out`)), timeoutMs);
    pending.set(id, (m) => {
      clearTimeout(timer);
      resolve(m);
    });
  });
}

/** One short stdout line per update, so a run can be read without opening the log. */
function summarize(update: Record<string, unknown>): void {
  const kind = update.sessionUpdate as string;
  if (kind === "agent_message_chunk" || kind === "agent_thought_chunk") {
    const text = (update.content as { text?: string } | undefined)?.text ?? "";
    process.stdout.write(kind === "agent_message_chunk" ? text : "");
    return;
  }
  const { title, status, kind: toolKind, toolCallId } = update as Record<string, string>;
  const extra = kind.startsWith("tool_call")
    ? ` ${toolCallId} ${toolKind ?? ""} ${status ?? ""} ${title ? JSON.stringify(title) : ""}`
    : "";
  console.log(`\n[${kind}]${extra}`);
}

function answer(msg: Message): void {
  const params = msg.params ?? {};
  if (msg.method === "session/request_permission") {
    const options = (params.options ?? []) as { optionId: string; kind?: string }[];
    const toolCall = params.toolCall as { title?: string } | undefined;
    const pick = options.find((o) => o.kind === values.permission);
    console.log(
      `\n[permission] ${JSON.stringify(toolCall?.title)} -> ${pick?.optionId ?? "cancelled"}`,
    );
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        outcome: pick ? { outcome: "selected", optionId: pick.optionId } : { outcome: "cancelled" },
      },
    });
    return;
  }
  if (msg.method === "elicitation/create") {
    send({ jsonrpc: "2.0", id: msg.id, result: { action: "cancel" } });
    return;
  }
  // fs and terminal stay unadvertised unless --client-caps says otherwise; refuse the rest.
  send({
    jsonrpc: "2.0",
    id: msg.id,
    error: { code: -32601, message: `${msg.method} not supported` },
  });
}

createInterface({ input: agent.stdout }).on("line", (line) => {
  let msg: Message;
  try {
    msg = JSON.parse(line) as Message;
  } catch {
    log("--", { stdout: line });
    return;
  }
  log("<-", msg);
  if (msg.method && msg.id !== undefined) answer(msg);
  else if (msg.method === "session/update")
    summarize(msg.params?.update as Record<string, unknown>);
  else if (msg.method) console.log(`\n[${msg.method}]`);
  else if (typeof msg.id === "number") pending.get(msg.id)?.(msg);
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  console.log(`log: ${logFile}\ncwd: ${cwd}`);
  const init = await request("initialize", {
    protocolVersion: 1,
    clientCapabilities: JSON.parse(values["client-caps"]),
    clientInfo: { name: "acp-probe", version: "0" },
  });
  console.log(`[initialize] ${JSON.stringify(init.result ?? init.error)}`);
  const echo = {
    name: "probe",
    command: process.execPath,
    args: [path.resolve(import.meta.dirname, "echo-mcp.ts")],
    env: [],
  };
  const created = await request("session/new", {
    cwd,
    mcpServers: values["echo-mcp"] ? [echo] : [],
    ...JSON.parse(values.new),
  });
  if (created.error) throw new Error(`session/new: ${JSON.stringify(created.error)}`);
  const sessionId = created.result?.sessionId as string;
  console.log(`[session/new] ${sessionId}`);
  for (const pair of values.set) {
    const [configId, ...value] = pair.split("=");
    const res = await request("session/set_config_option", {
      sessionId,
      configId,
      value: value.join("="),
    });
    console.log(`[set ${pair}] ${res.error ? JSON.stringify(res.error) : "ok"}`);
  }

  let cancelAfter: number | undefined;
  for (const step of values.step) {
    const [kind, ...rest] = step.split(":");
    const arg = rest.join(":");
    if (kind === "prompt" || kind === "content") {
      const timer =
        cancelAfter === undefined
          ? undefined
          : setTimeout(
              () => send({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId } }),
              cancelAfter,
            );
      cancelAfter = undefined;
      const res = await request("session/prompt", {
        sessionId,
        prompt: kind === "content" ? JSON.parse(arg) : [{ type: "text", text: arg }],
      });
      clearTimeout(timer);
      console.log(`\n[session/prompt] ${JSON.stringify(res.result ?? res.error)}`);
    } else if (kind === "call") {
      const method = rest[0];
      const params = JSON.parse(rest.slice(1).join(":") || "{}") as Record<string, unknown>;
      const res = await request(method, { sessionId, ...params });
      console.log(`[${method}] ${JSON.stringify(res.result ?? res.error)}`);
    } else if (kind === "cancel") {
      cancelAfter = Number(arg);
    } else if (kind === "wait") {
      await sleep(Number(arg));
    } else {
      throw new Error(`unknown step: ${step}`);
    }
  }
  await sleep(Number(values.linger));
}

main()
  .catch((err: unknown) => {
    console.error(String(err));
    process.exitCode = 1;
  })
  .finally(() => {
    agent.removeAllListeners("exit");
    agent.kill();
    console.log(`\nlog: ${logFile}`);
    process.exit();
  });
