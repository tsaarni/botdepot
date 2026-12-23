/** `AgentTransport` over the stdio of an agent process the server starts itself. */
import { type ChildProcess, spawn } from "node:child_process";
import type { AgentTransport, AgentTransportCallbacks } from "./agent-transport.ts";

/** How many trailing stderr lines are kept to explain an agent that fails or exits. */
const STDERR_TAIL_LINES = 20;
/** How long a closed agent gets to exit after SIGTERM before SIGKILL. */
const KILL_GRACE_MS = 3_000;

/** Every running launched agent, so none outlives the server. */
const running = new Set<ChildProcess>();
let exitHookInstalled = false;

/** Signal the agent's whole process group: `npx` and wrapper scripts start agents as children. */
function killGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    child.kill(signal);
  }
}

function installExitHook(): void {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.on("exit", () => {
    for (const child of running) killGroup(child, "SIGKILL");
  });
}

export interface ProcessExit {
  code: number | null;
  signal: NodeJS.Signals | null;
  /** Set when the process could not start, such as an unknown command. */
  error?: string;
  /** The last lines the agent wrote to stderr. */
  stderr: string[];
}

export interface ProcessSpec {
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
}

/** Runs an agent in its own process group with piped stdio; `close()` terminates the group. */
export class ProcessAgentTransport implements AgentTransport {
  private readonly child: ChildProcess;
  private callbacks: AgentTransportCallbacks = {};
  private readonly stderrTail: string[] = [];
  private stderrPartial = "";
  private spawnError?: string;
  private ended = false;

  constructor(spec: ProcessSpec, onExit: (exit: ProcessExit) => void) {
    installExitHook();
    this.child = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      env: spec.env,
      stdio: ["pipe", "pipe", "pipe"],
      detached: true,
    });
    running.add(this.child);
    this.child.stdout?.setEncoding("utf8");
    this.child.stdout?.on("data", (text: string) => this.callbacks.onData?.(text));
    this.child.stderr?.setEncoding("utf8");
    this.child.stderr?.on("data", (text: string) => this.keepStderr(text));
    this.child.stdin?.on("error", () => {
      // The agent exited while a frame was being written; `close` reports the exit.
    });
    this.child.on("error", (err) => {
      this.spawnError = err.message;
    });
    this.child.on("close", (code, signal) => {
      running.delete(this.child);
      if (this.stderrPartial) this.pushStderrLine(this.stderrPartial);
      this.ended = true;
      onExit({
        code,
        signal,
        ...(this.spawnError ? { error: this.spawnError } : {}),
        stderr: this.stderrTail,
      });
      this.callbacks.onClosed?.();
    });
  }

  setCallbacks(callbacks: AgentTransportCallbacks): void {
    Object.assign(this.callbacks, callbacks);
  }

  send(text: string): void {
    if (this.ended || !this.child.stdin?.writable) {
      throw new Error("Agent process is not running");
    }
    this.child.stdin.write(text);
  }

  close(): void {
    if (this.ended) return;
    this.child.stdin?.end();
    killGroup(this.child, "SIGTERM");
    const timer = setTimeout(() => killGroup(this.child, "SIGKILL"), KILL_GRACE_MS);
    timer.unref();
  }

  private keepStderr(text: string): void {
    const lines = (this.stderrPartial + text).split("\n");
    this.stderrPartial = lines.pop() ?? "";
    for (const line of lines) this.pushStderrLine(line);
  }

  private pushStderrLine(line: string): void {
    if (!line.trim()) return;
    this.stderrTail.push(line);
    if (this.stderrTail.length > STDERR_TAIL_LINES) this.stderrTail.shift();
  }
}
