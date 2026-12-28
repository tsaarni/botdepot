/** Attaches the mock agent (`tests/mock-agent/mock-agent.ts`) to a running BotDepot server. */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();

export interface MockOptions {
  /** The server's config dir; by default `server.json` is discovered as `botdepot attach` does. */
  configDir?: string;
  /** Mock agent flags, such as `--steer none` or `--hang-init`. */
  agentArgs?: string[];
  /** Extra `botdepot attach` flags, such as `--continue <id>`. */
  attachArgs?: string[];
  /** Where the agent works; the project by default. */
  cwd?: string;
  /** Keep the agent running after this process exits, with its output in this file. */
  logFile?: string;
}

export interface AttachedMock {
  url: string;
  sessionId: string;
  child: ChildProcess;
}

/** Run `botdepot attach` with the mock agent and wait for its session URL. */
export async function attachMockAgent(opts: MockOptions = {}): Promise<AttachedMock> {
  const args = [
    path.join(root, "src/cli/index.ts"),
    "attach",
    ...(opts.configDir ? ["--config-dir", opts.configDir] : []),
    ...(opts.attachArgs ?? []),
    "--",
    process.execPath,
    path.join(root, "tests/mock-agent/mock-agent.ts"),
    ...(opts.agentArgs ?? []),
  ];
  const cwd = opts.cwd ?? root;
  let child: ChildProcess;
  let readLog: () => string;
  const { logFile } = opts;
  if (logFile) {
    mkdirSync(path.dirname(logFile), { recursive: true });
    const fd = openSync(logFile, "w");
    child = spawn(process.execPath, args, { cwd, detached: true, stdio: ["ignore", fd, fd] });
    closeSync(fd);
    child.unref();
    readLog = () => readFileSync(logFile, "utf8");
  } else {
    child = spawn(process.execPath, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    // For a process that ends without stopping the mock.
    process.once("exit", () => child.kill());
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
  return { url, sessionId, child };
}
