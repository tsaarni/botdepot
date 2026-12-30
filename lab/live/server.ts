/**
 * A BotDepot server of the lab that runs the current code, and the sessions in it. It touches
 * neither `pnpm dev` nor the user's sessions. Real agents run as the user, with their login.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import type { ServerToUiMessage, UiToServerMessage } from "../../src/protocol/ws-ui.ts";
import { builtinAgents } from "../../src/server/agent/agent-commands.ts";
import { attachMockAgent } from "../../tests/harness/attach-mock.ts";
import {
  openUi,
  reachMcpServer,
  type ServerAccess,
  serverAt,
} from "../../tests/harness/server-access.ts";
import { SessionClient } from "../../tests/harness/session-client.ts";
import { MockSession } from "./mock-session.ts";
import { Session, type SessionSetup } from "./session.ts";

export interface LaunchOptions extends SessionSetup {
  /** Where the agent works: by default an empty folder that goes away, or the project for the mock. */
  cwd?: string;
}

/** How agents call the tools of BotDepot. */
export type ToolAccess = "mcp" | "cli";

export class LabServer implements ServerAccess {
  readonly url: string;
  readonly token: string;
  /** Keeps `sessions/<id>/` for each session. The caller removes it. */
  readonly stateDir: string;
  readonly sessions: Session[] = [];
  private readonly child: ChildProcess;
  private readonly configDir: string;
  /** The `botdepot attach` of each mock. */
  private readonly mocks: ChildProcess[] = [];
  /** Working folders and what the mocks read. */
  private readonly folder = mkdtempSync(path.join(os.tmpdir(), "botdepot-lab-"));

  private constructor(child: ChildProcess, configDir: string, stateDir: string) {
    const { url, token } = serverAt(configDir);
    this.url = url;
    this.token = token;
    this.child = child;
    this.configDir = configDir;
    this.stateDir = stateDir;
  }

  /** Starts a server that finds and keeps its sessions in `stateDir`. Real agents can run in it. */
  static async start(stateDir: string, tools: ToolAccess = "mcp"): Promise<LabServer> {
    mkdirSync(stateDir, { recursive: true });
    const port = await freePort();
    const child = spawn(process.execPath, ["tests/harness/test-server.ts"], {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        BOTDEPOT_TEST_PORT: String(port),
        BOTDEPOT_TEST_AGENTS: Object.keys(builtinAgents).join(","),
        BOTDEPOT_TEST_TOOLS: tools,
        BOTDEPOT_TEST_STATE_DIR: stateDir,
      },
    });
    // For a process that ends without `close`.
    process.once("exit", () => child.kill());
    let log = "";
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk: Buffer) => {
        log += chunk;
      });
    while (!(await answers(`http://127.0.0.1:${port}`))) {
      if (child.exitCode !== null) throw new Error(`The test server did not start:\n${log}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const configDir = path.join(process.cwd(), ".cache", "test-run", String(port), "config");
    return new LabServer(child, configDir, stateDir);
  }

  /** Starts the mock agent, and returns when it is ready for a prompt. */
  async launchMock({ cwd, ...setup }: LaunchOptions): Promise<MockSession> {
    const stepsFile = path.join(this.folder, `steps-${randomUUID()}.json`);
    const { sessionId, child } = await attachMockAgent({
      configDir: this.configDir,
      cwd,
      agentArgs: ["--steps", stepsFile],
    });
    this.mocks.push(child);
    const client = await SessionClient.connect(this, sessionId);
    const session = new MockSession(this, client, stepsFile, setup);
    this.sessions.push(session);
    await client.waitForStatus("idle");
    await reachMcpServer(this, sessionId);
    await session.setUp(setup);
    return session;
  }

  /** Starts a real agent as the web UI does, and returns when it is ready for a prompt. */
  async launchReal(agent: string, { cwd, ...setup }: LaunchOptions): Promise<Session> {
    const dir = cwd ? path.resolve(cwd) : mkdtempSync(path.join(this.folder, "work-"));
    const client = await SessionClient.connect(this, await this.launchSession(agent, dir));
    const session = new Session(this, client, agent, { ...setup, timeoutMs: 240_000 });
    this.sessions.push(session);
    await client.waitFor(({ status }) => status !== "connecting", `${agent} to be ready`, 120_000);
    if (session.status !== "idle") {
      const notice = session.items.findLast((i) => i.kind === "notice");
      throw new Error(`${agent} did not start: ${notice?.kind === "notice" ? notice.message : ""}`);
    }
    await session.setUp(setup);
    return session;
  }

  /** The session `id`, which was in `stateDir` when the server started. */
  async endedSession(id: string): Promise<Session> {
    const client = await SessionClient.connect(this, id);
    const session = new Session(this, client, client.data.agentName ?? "agent", { timeoutMs: 0 });
    this.sessions.push(session);
    return session;
  }

  /** Ends the agents and the server. */
  async close(): Promise<void> {
    await Promise.all(this.sessions.map((session) => session.close()));
    await Promise.all(this.mocks.map(stop));
    await stop(this.child);
    rmSync(this.folder, { recursive: true, force: true });
  }

  private async launchSession(agentId: string, cwd: string): Promise<string> {
    const ws = await openUi(this);
    try {
      return await new Promise<string>((resolve, reject) => {
        ws.addEventListener("close", () => reject(new Error("The server closed the connection")));
        ws.addEventListener("message", (event) => {
          const msg = JSON.parse(String(event.data)) as ServerToUiMessage;
          if (msg.type === "session.launched") resolve(msg.sessionId);
          if (msg.type === "launch.failed")
            reject(new Error(`Launching ${agentId} failed: ${msg.error}`));
        });
        const msg: UiToServerMessage = { type: "session.launch", requestId: "1", agentId, cwd };
        ws.send(JSON.stringify(msg));
      });
    } finally {
      ws.close();
    }
  }
}

/** Whether the server at `url` answers, with whatever status. */
const answers = (url: string) =>
  fetch(url).then(
    () => true,
    () => false,
  );

function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const force = setTimeout(() => child.kill("SIGKILL"), 5000);
    child.once("exit", () => {
      clearTimeout(force);
      resolve();
    });
    child.kill("SIGTERM");
  });
}

export function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => resolve(typeof address === "object" && address ? address.port : 0));
    });
  });
}
