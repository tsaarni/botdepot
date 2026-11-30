/** Thin CLI launcher: connects via `server.json` or `botdepot://`, spawns an ACP agent, and resumes across disconnects. */
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type ConnectionTarget,
  connectionFromServerConfig,
  isUnencryptedRemote,
  parseConnection,
} from "../protocol/connect.ts";
import type {
  AgentStreamFrame,
  AttachedResponse,
  AttachRequest,
  ClientOs,
  ReadyNotification,
  ResumedResponse,
  ResumeRequest,
} from "../protocol/ws-agent.ts";
import type { HostRpcRequest } from "../protocol/ws-host.ts";
import { encodeHostRpcResponse, handleHostRpc } from "../shared/host-fs.ts";
import { discoverServerConfig, stateDir } from "../shared/paths.ts";
import { type CliSocket, openPlainWebSocket, PinnedWebSocket } from "./tls-client.ts";

const MAX_BUFFER_FRAMES = 1024;
const HEARTBEAT_INTERVAL_MS = 15_000;
const INITIAL_RECONNECT_MS = 500;
const MAX_RECONNECT_MS = 10_000;

export interface AttachArgs {
  configDir?: string;
  connect?: string;
  auth?: string;
  title?: string;
  /** Continue an ended session: by id, or (empty object) the newest one here with this agent. */
  continue?: { sessionId?: string };
  command: string;
  args: string[];
}

export type ResolvedAttachTarget =
  | { kind: "remote"; target: ConnectionTarget }
  /** Found through `server.json`; `configDir` is passed on to the agent. */
  | { kind: "local"; target: ConnectionTarget; configDir: string };

export function detectClientOs(platform: NodeJS.Platform = process.platform): ClientOs {
  if (platform === "darwin") return "macos";
  if (platform === "linux") return "linux";
  throw new Error(`Unsupported OS: ${platform} (supported: linux, macos)`);
}

export function parseMacOsPlatformUuid(ioregOutput: string): string | null {
  const match = /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(ioregOutput);
  return match?.[1]?.trim() || null;
}

function readTrimmedFile(filePath: string): string | null {
  try {
    const content = readFileSync(filePath, "utf8").trim();
    return content || null;
  } catch {
    return null;
  }
}

/**
 * Return a stable unique host ID on Linux (`/etc/machine-id`) and macOS (`IOPlatformUUID`).
 * Falls back to a persisted UUID in the local state directory if OS hardware/machine IDs are unavailable.
 */
export function getUniqueHostId(clientOs: ClientOs = detectClientOs()): string {
  if (clientOs === "linux") {
    const machineId =
      readTrimmedFile("/etc/machine-id") ?? readTrimmedFile("/var/lib/dbus/machine-id");
    if (machineId) return machineId;
  } else if (clientOs === "macos") {
    try {
      const output = execFileSync("ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      const uuid = parseMacOsPlatformUuid(output);
      if (uuid) return uuid;
    } catch {
      // Fall through to persisted fallback ID.
    }
  }

  try {
    const dir = stateDir();
    const file = path.join(dir, "host-id");
    if (existsSync(file)) {
      const existing = readTrimmedFile(file);
      if (existing) return existing;
    }
    const generated = randomUUID();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(file, `${generated}\n`, { mode: 0o600 });
    return generated;
  } catch {
    return randomUUID();
  }
}

export function resolveAttachTarget(opts: {
  cwd: string;
  configDir?: string;
  connect?: string;
  auth?: string;
  env?: NodeJS.ProcessEnv;
}): ResolvedAttachTarget {
  const env = opts.env ?? process.env;
  const connectRaw = opts.connect ?? env.BOTDEPOT_CONNECT?.trim();
  const authRaw = opts.auth ?? env.BOTDEPOT_AUTH?.trim();
  if (connectRaw || authRaw) {
    if (!connectRaw) {
      throw new Error(
        "Missing --connect <https://...|http://...> (or BOTDEPOT_CONNECT) when using --auth.",
      );
    }
    if (!authRaw) {
      throw new Error("Missing --auth <token>[.<fp>] (or BOTDEPOT_AUTH) when using --connect.");
    }
    return { kind: "remote", target: parseConnection(connectRaw, authRaw) };
  }

  const discovered = discoverServerConfig(opts.cwd, opts.configDir);
  return {
    kind: "local",
    target: connectionFromServerConfig(discovered.config),
    configDir: discovered.configDir,
  };
}

export function parseAttachArgs(argv: string[]): AttachArgs {
  let configDir: string | undefined;
  let connect: string | undefined;
  let auth: string | undefined;
  let title: string | undefined;
  let continueSession: { sessionId?: string } | undefined;
  let i = 0;

  while (i < argv.length) {
    const arg = argv[i];
    if (arg === "--") {
      i += 1;
      break;
    }
    if (arg === "--config-dir") {
      const value = argv[i + 1];
      if (!value) throw new Error("Missing value for --config-dir");
      configDir = value;
      i += 2;
      continue;
    }
    if (arg.startsWith("--config-dir=")) {
      configDir = arg.slice("--config-dir=".length);
      i += 1;
      continue;
    }
    if (arg === "--connect") {
      const value = argv[i + 1];
      if (!value) throw new Error("Missing value for --connect");
      connect = value;
      i += 2;
      continue;
    }
    if (arg.startsWith("--connect=")) {
      connect = arg.slice("--connect=".length);
      i += 1;
      continue;
    }
    if (arg === "--auth") {
      const value = argv[i + 1];
      if (!value) throw new Error("Missing value for --auth");
      auth = value;
      i += 2;
      continue;
    }
    if (arg.startsWith("--auth=")) {
      auth = arg.slice("--auth=".length);
      i += 1;
      continue;
    }
    if (arg === "--title") {
      const value = argv[i + 1]?.trim();
      if (!value) throw new Error("Missing value for --title");
      title = value;
      i += 2;
      continue;
    }
    if (arg.startsWith("--title=")) {
      const value = arg.slice("--title=".length).trim();
      if (!value) throw new Error("Missing value for --title");
      title = value;
      i += 1;
      continue;
    }
    if (arg === "--continue") {
      const value = argv[i + 1];
      const hasId = value !== undefined && !value.startsWith("-");
      continueSession = hasId ? { sessionId: value } : {};
      i += hasId ? 2 : 1;
      continue;
    }
    if (arg.startsWith("--continue=")) {
      const value = arg.slice("--continue=".length).trim();
      if (!value) throw new Error("Missing value for --continue=");
      continueSession = { sessionId: value };
      i += 1;
      continue;
    }
    if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    }
    break;
  }

  const rest = argv.slice(i);
  if (rest.length === 0) {
    throw new Error(
      [
        "Usage: botdepot attach [--title <title>] [--continue [<session-id>]] [--connect <https://...> --auth <token>.<fp> | --connect <http://...> --auth <token>] [--config-dir <dir>] -- <agent-command> [args...]",
        "Example: botdepot attach -- agy acp",
        "Example: botdepot attach --continue -- agy acp   (continue the newest ended session here)",
        "Example: botdepot attach --title 'API refactor' -- agy acp",
        "Example: botdepot attach --connect https://192.168.1.10:5173 --auth <token>.<fp> -- agy acp",
      ].join("\n"),
    );
  }

  return {
    configDir,
    connect,
    auth,
    title,
    ...(continueSession ? { continue: continueSession } : {}),
    command: rest[0],
    args: rest.slice(1),
  };
}

function openTargetSocket(
  resolved: ResolvedAttachTarget,
  pathname: string,
  extraHeaders: Record<string, string> = {},
): CliSocket {
  const { target } = resolved;
  const headers = { authorization: `Bearer ${target.token}`, ...extraHeaders };
  return target.secure
    ? new PinnedWebSocket(target, pathname, headers)
    : openPlainWebSocket(`${target.url.replace(/^http/, "ws")}${pathname}`, headers);
}

function waitForOpen(ws: CliSocket, displayUrl: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    ws.onOpen(() => {
      if (settled) return;
      settled = true;
      resolve();
    });
    ws.onError((err) => {
      if (settled) return;
      settled = true;
      reject(new Error(`Could not connect to botdepot server at ${displayUrl}: ${err.message}`));
    });
    ws.onClose((code, reason) => {
      if (settled) return;
      settled = true;
      reject(new Error(`Connection closed before open (${code}${reason ? `: ${reason}` : ""})`));
    });
  });
}

function waitForFirstMessage<T>(ws: CliSocket): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    ws.onMessage((raw) => {
      if (settled) return;
      settled = true;
      try {
        resolve(JSON.parse(String(raw)) as T);
      } catch (err) {
        reject(err);
      }
    });
    ws.onClose((code, reason) => {
      if (settled) return;
      settled = true;
      const err = new Error(
        `Server closed connection before handshake: ${reason || code}`,
      ) as Error & {
        code?: number;
      };
      err.code = code;
      reject(err);
    });
  });
}

export async function runAttach(argv: string[]): Promise<void> {
  const {
    configDir,
    connect,
    auth,
    title,
    continue: continueSession,
    command: agentCommand,
    args: agentArgs,
  } = parseAttachArgs(argv);
  const cwd = process.cwd();
  const clientOs = detectClientOs();
  const hostId = getUniqueHostId(clientOs);
  const hostname = os.hostname();
  const homeDir = os.homedir();
  const hostCommand = process.argv[0] ?? process.execPath;
  const hostArgs = process.argv.slice(1);
  const resolved = resolveAttachTarget({ cwd, configDir, connect, auth });
  const displayUrl = resolved.target.url;
  if (isUnencryptedRemote(resolved.target)) {
    console.error(
      `Warning: ${resolved.target.url} is plain HTTP; the token and the session are not encrypted.`,
    );
  }

  let agentWs = openTargetSocket(resolved, "/ws/agent");
  await waitForOpen(agentWs, displayUrl);

  const hello: AttachRequest = {
    type: "attach",
    hostId,
    hostname,
    os: clientOs,
    homeDir,
    cwd,
    pid: process.pid,
    ...(title ? { title } : {}),
    resumable: true,
    hostCommand,
    hostArgs,
    agentCommand,
    agentArgs,
    ...(continueSession ? { continue: continueSession } : {}),
  };
  const attachedPromise = waitForFirstMessage<AttachedResponse>(agentWs);
  agentWs.send(JSON.stringify(hello));
  const attached = await attachedPromise;

  console.error(`Session ready: ${attached.url}`);

  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    BOTDEPOT_SESSION_ID: attached.sessionId,
  };
  if (resolved.kind === "remote") {
    childEnv.BOTDEPOT_CONNECT = resolved.target.url;
    childEnv.BOTDEPOT_AUTH = resolved.target.auth;
  } else {
    childEnv.BOTDEPOT_CONFIG_DIR = resolved.configDir;
  }

  const child = spawn(agentCommand, agentArgs, {
    cwd,
    stdio: ["pipe", "pipe", "inherit"],
    env: childEnv,
  });

  let shuttingDown = false;
  let reconnecting = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let pongPending = false;
  let hostWs: CliSocket | null = openHostChannel(resolved, attached.sessionId, cwd);

  const outBuffer: Array<{ seq: number; data: string }> = [];
  let nextSendSeq = 1;
  let lastReceivedSeq = 0;

  const pruneAcked = (seq: number) => {
    let keepFrom = 0;
    while (keepFrom < outBuffer.length && outBuffer[keepFrom].seq <= seq) {
      keepFrom += 1;
    }
    if (keepFrom > 0) outBuffer.splice(0, keepFrom);
  };

  const stopHeartbeat = () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    pongPending = false;
  };

  const startHeartbeat = (ws: CliSocket) => {
    stopHeartbeat();
    if (!ws.ping) return;
    heartbeatTimer = setInterval(() => {
      if (agentWs !== ws || !ws.isOpen) {
        stopHeartbeat();
        return;
      }
      if (pongPending) {
        ws.close(1006, "Heartbeat timeout");
        return;
      }
      pongPending = true;
      ws.ping?.();
    }, HEARTBEAT_INTERVAL_MS);
    heartbeatTimer.unref?.();
  };

  const closeAllSockets = (code = 1000, reason = "") => {
    stopHeartbeat();
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    agentWs.close(code, reason);
    hostWs?.close(code, reason);
    hostWs = null;
  };

  const wireAgentSocket = (ws: CliSocket) => {
    ws.onPong(() => {
      pongPending = false;
    });

    ws.onMessage((raw) => {
      pongPending = false;
      let frame: AgentStreamFrame;
      try {
        frame = JSON.parse(String(raw)) as AgentStreamFrame;
      } catch {
        return;
      }
      if (frame.type === "ack" && typeof frame.seq === "number") {
        pruneAcked(frame.seq);
        return;
      }
      if (
        frame.type === "data" &&
        typeof frame.seq === "number" &&
        typeof frame.data === "string"
      ) {
        if (frame.seq <= lastReceivedSeq) return;
        lastReceivedSeq = frame.seq;
        if (agentWs === ws && ws.isOpen) {
          ws.send(JSON.stringify({ type: "ack", seq: lastReceivedSeq } satisfies AgentStreamFrame));
        }
        if (!child.stdin.destroyed) {
          child.stdin.write(frame.data);
        }
      }
    });

    ws.onClose((code) => {
      if (agentWs !== ws) return;
      stopHeartbeat();
      if (shuttingDown) return;

      if (code === 1000) {
        shuttingDown = true;
        if (!child.killed) child.kill("SIGTERM");
        hostWs?.close(1000);
        process.exit(0);
      }

      if (code === 4404) {
        console.error(`Session ${attached.sessionId} is no longer active on the server; exiting.`);
        shuttingDown = true;
        if (!child.killed) child.kill("SIGTERM");
        hostWs?.close(1000);
        process.exit(1);
      }

      scheduleReconnect(INITIAL_RECONNECT_MS);
    });

    ws.onError(() => {
      // Close handler triggers reconnect.
    });

    startHeartbeat(ws);
  };

  const scheduleReconnect = (delayMs: number) => {
    if (shuttingDown || reconnecting) return;
    reconnecting = true;
    if (delayMs === INITIAL_RECONNECT_MS) {
      console.error(`Connection to ${displayUrl} lost — keeping agent alive and reconnecting...`);
    }
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void attemptResume(delayMs);
    }, delayMs);
  };

  const attemptResume = async (delayMs: number) => {
    if (shuttingDown) return;
    const nextWs = openTargetSocket(resolved, "/ws/agent");
    try {
      await waitForOpen(nextWs, displayUrl);
      const resumedPromise = waitForFirstMessage<ResumedResponse>(nextWs);
      const req: ResumeRequest = {
        type: "resume",
        sessionId: attached.sessionId,
        lastReceivedSeq,
      };
      nextWs.send(JSON.stringify(req));
      const resumed = await resumedPromise;

      reconnecting = false;
      agentWs = nextWs;
      wireAgentSocket(nextWs);

      pruneAcked(resumed.lastReceivedSeq);
      for (const entry of outBuffer) {
        if (nextWs.isOpen) {
          nextWs.send(
            JSON.stringify({
              type: "data",
              seq: entry.seq,
              data: entry.data,
            } satisfies AgentStreamFrame),
          );
        }
      }

      hostWs?.close(1000);
      hostWs = openHostChannel(resolved, attached.sessionId, cwd);
      console.error(`Reconnected to session ${attached.sessionId}`);
    } catch (err) {
      nextWs.close(1006);
      const code = (err as { code?: number } | null)?.code;
      if (code === 4404) {
        console.error(`Session ${attached.sessionId} is no longer active on the server; exiting.`);
        shuttingDown = true;
        if (!child.killed) child.kill("SIGTERM");
        process.exit(1);
      }
      reconnecting = false;
      const nextDelay = Math.min(delayMs * 2, MAX_RECONNECT_MS);
      scheduleReconnect(nextDelay);
    }
  };

  child.on("error", (err) => {
    console.error(`Failed to spawn \`${agentCommand}\`: ${err.message}`);
    shuttingDown = true;
    closeAllSockets(1000, "Agent failed to spawn");
    process.exit(1);
  });

  child.stdout.on("data", (chunk: Buffer) => {
    const seq = nextSendSeq++;
    const data = chunk.toString("utf8");
    outBuffer.push({ seq, data });
    if (outBuffer.length > MAX_BUFFER_FRAMES) {
      outBuffer.splice(0, outBuffer.length - MAX_BUFFER_FRAMES);
    }
    if (agentWs.isOpen) {
      agentWs.send(JSON.stringify({ type: "data", seq, data } satisfies AgentStreamFrame));
    }
  });

  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (!child.killed) child.kill(signal);
    closeAllSockets(1000, `Client ${signal}`);
  };

  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));

  child.on("exit", (code) => {
    shuttingDown = true;
    closeAllSockets(1000, "Agent exited");
    process.exit(code ?? 0);
  });

  wireAgentSocket(agentWs);

  // Signal server that stdio pipes are wired and ready for ACP traffic.
  const ready: ReadyNotification = { type: "ready" };
  agentWs.send(JSON.stringify(ready));
}

function openHostChannel(
  resolved: ResolvedAttachTarget,
  sessionId: string,
  cwd: string,
): CliSocket {
  const hostWs = openTargetSocket(resolved, "/ws/host", {
    "x-botdepot-session": sessionId,
  });

  hostWs.onMessage((raw) => {
    let req: HostRpcRequest;
    try {
      req = JSON.parse(String(raw)) as HostRpcRequest;
    } catch {
      return;
    }
    if (typeof req.id !== "number" || typeof req.method !== "string") return;
    const response = handleHostRpc(req, cwd);
    if (hostWs.isOpen) {
      hostWs.send(encodeHostRpcResponse(response));
    }
  });

  // Host channel errors are non-fatal: never tear down the running ACP agent.
  hostWs.onError(() => {});
  return hostWs;
}
