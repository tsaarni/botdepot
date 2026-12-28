/**
 * Starts an isolated Vite dev server for Playwright on `BOTDEPOT_TEST_PORT`, with its config,
 * state, and Vite cache in `.cache/test-run/<port>`. Each run has its own dir, so a server left
 * over from an earlier run can never write into the current run's cache or wipe its config. Vite
 * runs in this process, so killing it, even with SIGKILL, leaves no orphaned Vite behind. The dir
 * is removed on exit, unlike the state in `BOTDEPOT_TEST_STATE_DIR` when that is set, and dirs of runs whose server is gone are removed at start.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createServer } from "vite";

const root = process.cwd();
const port = process.env.BOTDEPOT_TEST_PORT;
if (!port) throw new Error("BOTDEPOT_TEST_PORT is set by playwright.config.ts");

const runsDir = path.join(root, ".cache", "test-run");
/** Tests find the server's `server.json` here by the same port; see `tests/browser/session.spec.ts`. */
const runDir = path.join(runsDir, port);
const pidFile = path.join(runDir, "pid");

/** True when a process with this pid is running. */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Removes run dirs whose server is gone, including dirs from before runs had their own. */
function removeStaleRuns(): void {
  let names: string[];
  try {
    names = readdirSync(runsDir);
  } catch {
    return;
  }
  for (const name of names) {
    const dir = path.join(runsDir, name);
    let pid = Number.NaN;
    try {
      pid = Number.parseInt(readFileSync(path.join(dir, "pid"), "utf8"), 10);
    } catch {}
    try {
      // A run that starts now has no pid file for a moment, and another start can remove the same dir.
      if (Number.isFinite(pid) ? isAlive(pid) : Date.now() - statSync(dir).mtimeMs < 60_000)
        continue;
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
}

removeStaleRuns();
rmSync(runDir, { recursive: true, force: true });
mkdirSync(path.join(runDir, "config"), { recursive: true });
mkdirSync(path.join(runDir, "state"), { recursive: true });
writeFileSync(pidFile, String(process.pid));

// The launch form's agents: the mock agent, and the real ones that the lab asks for
// (`lab/live/server.ts`). Browser tests ask for none.
const realAgents = (process.env.BOTDEPOT_TEST_AGENTS ?? "").split(",").filter(Boolean);
writeFileSync(
  path.join(runDir, "config", "config.yaml"),
  [
    `tools: ${process.env.BOTDEPOT_TEST_TOOLS || "mcp"}`,
    "agents:",
    "  mock:",
    "    name: Mock agent",
    `    command: ${JSON.stringify(process.execPath)}`,
    `    args: [${JSON.stringify(path.join(root, "tests", "mock-agent", "mock-agent.ts"))}]`,
    ...realAgents.map((id) => `  ${id}: {}`),
    "",
  ].join("\n"),
);

process.env.BOTDEPOT_CONFIG_DIR = path.join(runDir, "config");
process.env.BOTDEPOT_STATE_DIR = process.env.BOTDEPOT_TEST_STATE_DIR || path.join(runDir, "state");
process.env.BOTDEPOT_VITE_CACHE_DIR = path.join(runDir, "vite");

const server = await createServer({ server: { port: Number(port), strictPort: true } });
await server.listen();
server.printUrls();

// Vite closes the server and exits on SIGTERM itself; remove the run dir however the process ends.
process.on("exit", () => rmSync(runDir, { recursive: true, force: true }));
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void server.close().finally(() => process.exit(0));
  });
}
