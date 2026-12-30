/** `speed`: how fast the built app switches to, updates, and hovers over a copy of a stored session. */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import {
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { type CDPSession, chromium, type Page } from "@playwright/test";
import type { SessionInfo, TeamMember } from "../src/protocol/ws-ui.ts";
import { sessionsDir } from "../src/shared/paths.ts";
import { logIn } from "../tests/harness/login.ts";
import { serverAt } from "../tests/harness/server-access.ts";
import { freePort } from "./live/server.ts";

const run = promisify(execFile);

/** What the working tree has that a build does not read. */
const NOT_BUILT = new Set([".git", ".cache", "node_modules", "dist", "test-results"]);
/** How many other sessions the drawer lists, each by its log alone. */
const OTHER_SESSIONS = 12;
const SWITCHES = 3;
const UPDATES = 10;

export interface SpeedOptions {
  /** A commit to measure too, such as `main`. */
  against?: string;
}

/** The figures of one version, by what they measure. */
type Figures = Record<string, string>;

/**
 * Measures the working tree with the stored session `id`, and prints a table. It builds the app as
 * a release does, and runs it on copies of the session and of the logs of some others, in a
 * temporary folder that goes away. The figures are only good for comparing versions with each
 * other on one computer, while it does little else.
 */
export async function speed(id: string, { against }: SpeedOptions = {}): Promise<void> {
  if (!/^[\w-]+$/.test(id) || !existsSync(path.join(sessionsDir(), id)))
    throw new Error(`speed: there is no session ${id} in ${sessionsDir()}`);
  const folder = mkdtempSync(path.join(os.tmpdir(), "botdepot-speed-"));
  try {
    const versions = [...(against ? [against] : []), undefined];
    const apps = versions.map((commit, i) => ({ commit, dir: path.join(folder, String(i)) }));
    await Promise.all(apps.map(({ commit, dir }) => build(dir, commit)));
    const table: Record<string, Figures> = {};
    // One after the other, so that they do not slow each other down.
    for (const { commit, dir } of apps)
      for (const [name, figure] of Object.entries(await measure(dir, id)))
        table[name] = { ...table[name], [commit ?? "working tree"]: figure };
    console.table(table);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Builds `commit`, or the working tree, in the new folder `dir`. */
async function build(dir: string, commit: string | undefined): Promise<void> {
  mkdirSync(dir);
  if (commit === undefined) {
    for (const name of await readdir("."))
      if (!NOT_BUILT.has(name)) cpSync(name, path.join(dir, name), { recursive: true });
  } else {
    const tar = `${dir}.tar`;
    await run("git", ["archive", "-o", tar, commit]);
    await run("tar", ["-xf", tar, "-C", dir]);
  }
  symlinkSync(path.resolve("node_modules"), path.join(dir, "node_modules"));
  const vite = path.resolve("node_modules/vite/bin/vite.js");
  // The first build empties `dist`.
  for (const config of ["vite.config.ts", "vite.cli.config.ts", "vite.server.config.ts"])
    await run(process.execPath, [vite, "build", "--config", config], { cwd: dir });
}

/** Copies session `id`, and the logs of some others, to where the server of `dir` finds them. */
async function copySessions(stateDir: string, id: string): Promise<void> {
  const copy = (name: string) =>
    cpSync(path.join(sessionsDir(), name), path.join(stateDir, "sessions", name), {
      recursive: true,
      // Shares the data on file systems that can.
      mode: constants.COPYFILE_FICLONE,
    });
  copy(id);
  const others = (await readdir(sessionsDir()))
    .filter((name) => name !== id && existsSync(path.join(sessionsDir(), name, "session.jsonl")))
    .slice(0, OTHER_SESSIONS);
  for (const name of others) copy(path.join(name, "session.jsonl"));
}

/** Runs the app in `dir`, and measures it in a browser. */
async function measure(dir: string, id: string): Promise<Figures> {
  const [configDir, stateDir] = [path.join(dir, "config"), path.join(dir, "state")];
  await copySessions(stateDir, id);
  const url = `http://127.0.0.1:${await freePort()}`;
  const server = spawn(
    process.execPath,
    [path.join(dir, "dist/cli.js"), "serve", "--listen", url.replace("http://", "")],
    {
      env: { ...process.env, BOTDEPOT_CONFIG_DIR: configDir, BOTDEPOT_STATE_DIR: stateDir },
      stdio: "ignore",
    },
  );
  const stop = () => server.kill();
  // For a script that ends early.
  process.once("exit", stop);
  const browser = await chromium.launch();
  try {
    await answers(url, server);
    const context = await browser.newContext({ baseURL: url });
    await logIn(context, serverAt(configDir).token);
    const page = await context.newPage();
    return await new Measurement(page, await context.newCDPSession(page), id).all();
  } finally {
    await browser.close();
    process.off("exit", stop);
    const ended = new Promise((resolve) => server.once("exit", resolve));
    if (server.exitCode === null && server.kill()) await ended;
  }
}

/** Waits until the server at `url` answers. */
async function answers(url: string, server: ChildProcess): Promise<void> {
  for (;;) {
    if (server.exitCode !== null) throw new Error("speed: the server did not start");
    const up = await fetch(url).then(
      () => true,
      () => false,
    );
    if (up) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** One page of the app, and what is measured in it. */
class Measurement {
  private readonly page: Page;
  private readonly cdp: CDPSession;
  private readonly id: string;
  private sessions: SessionInfo[] = [];
  /** The characters of the last `session.data`. */
  private received = 0;

  constructor(page: Page, cdp: CDPSession, id: string) {
    this.page = page;
    this.cdp = cdp;
    this.id = id;
  }

  async all(): Promise<Figures> {
    const { page, id } = this;
    page.on("websocket", (socket) =>
      socket.on("framereceived", ({ payload }) => {
        const text = String(payload);
        if (text.startsWith('{"type":"session.list"')) this.sessions = JSON.parse(text).sessions;
        if (text.startsWith('{"type":"session.data"')) this.received = text.length;
      }),
    );
    // Keeps the app's socket, so that `tell` can play the server without a proxy in between.
    await page.addInitScript(() => {
      window.WebSocket = class extends WebSocket {
        constructor(...args: ConstructorParameters<typeof WebSocket>) {
          super(...args);
          Object.assign(window, { labSocket: this });
        }
      };
    });
    await this.cdp.send("Performance.enable");
    await page.goto("/");
    // The list of sessions comes with the first messages.
    while (this.sessions.length === 0) await page.waitForTimeout(50);

    const first = await this.switchTo();
    const switches = [];
    for (let i = 0; i < SWITCHES; i++) switches.push(await this.switchTo());
    const elements = await page.evaluate(() => document.querySelectorAll("*").length);
    // The server still highlights old diffs, and sends them.
    await page.waitForTimeout(2000);

    const me = this.sessions.find((session) => session.id === id);
    const others = this.sessions.filter((session) => session.id !== id);
    if (!me || !others[0]) throw new Error("speed: needs the session and one more in the list");
    const { team: _, ...alone } = me;
    const other = { ...others[0], team: undefined };
    const teamAt = (step: number): TeamMember[] =>
      others.slice(0, 2).map((mate) => ({
        sessionId: mate.id,
        name: mate.name,
        title: mate.title,
        agentName: mate.agentName,
        status: step % 2 ? "running" : "idle",
      }));

    const updateOther = await this.perStep(UPDATES, (i) => this.tell(other, i));
    const updateAlone = await this.perStep(UPDATES, (i) => this.tell(alone, i));
    await this.tell({ ...alone, team: teamAt(1) }, 0);
    const updateTeam = await this.perStep(UPDATES, (i) =>
      this.tell({ ...alone, team: teamAt(i) }, i),
    );

    await page.getByRole("button", { name: "Open sessions" }).click();
    const rows = page.locator(".session-row");
    await rows.first().waitFor();
    const hover = await this.perStep(Math.min(await rows.count(), UPDATES), async (i) => {
      await rows.nth(i).hover();
      // The hover card moves to the row after a moment.
      await page.waitForTimeout(180);
    });

    return {
      "message on a switch": `${(this.received / 1e6).toFixed(1)} MB`,
      "page elements": String(elements),
      "first switch since the server started": ms(first.shown),
      "switch, until it shows": ms(median(switches.map((one) => one.shown))),
      "switch, main thread": ms(median(switches.map((one) => one.busy))),
      "update of another session": ms(updateOther),
      "update of this session": ms(updateAlone),
      "update of this session in a team": ms(updateTeam),
      "pointing at a drawer row": ms(hover),
    };
  }

  /** Goes from another session to this one; `busy` is the time of the main thread. */
  private async switchTo(): Promise<{ shown: number; busy: number }> {
    // The app keeps the session shown last, so going by the start screen would load nothing.
    const other = this.sessions.find((session) => session.id !== this.id);
    if (!other) throw new Error("speed: needs one more session in the list");
    await this.show(other.id);
    await this.page.waitForTimeout(500);
    const [busy, start] = [await this.busy(), performance.now()];
    await this.show(this.id);
    return { shown: performance.now() - start, busy: (await this.busy()) - busy };
  }

  /** Opens session `id`, and waits until its timeline takes the place of the one before. */
  private async show(id: string): Promise<void> {
    await this.page.evaluate(() =>
      document.querySelector(".timeline-frame")?.setAttribute("data-lab-old", ""),
    );
    await this.go(`/s/${id}`);
    const frame = this.page.locator(".timeline-frame:not([data-lab-old])");
    await frame.waitFor({ state: "attached", timeout: 30_000 });
    await this.painted();
  }

  /** Changes the address as Back and Forward do. */
  private go(address: string): Promise<void> {
    return this.page.evaluate((to) => {
      history.pushState(null, "", to);
      dispatchEvent(new PopStateEvent("popstate"));
    }, address);
  }

  /** The app gets the info of a session, as if the server had sent it. */
  private async tell(session: SessionInfo, step: number): Promise<void> {
    const msg = { type: "session.info", session: { ...session, updatedAt: Date.now() + step } };
    await this.page.evaluate((data) => {
      const { labSocket } = window as unknown as { labSocket: WebSocket };
      labSocket.dispatchEvent(new MessageEvent("message", { data }));
    }, JSON.stringify(msg));
    await this.painted();
  }

  /** The time of the main thread for each of `count` calls of `step`. */
  private async perStep(count: number, step: (i: number) => Promise<void>): Promise<number> {
    const start = await this.busy();
    for (let i = 0; i < count; i++) await step(i);
    return ((await this.busy()) - start) / count;
  }

  private async busy(): Promise<number> {
    const { metrics } = await this.cdp.send("Performance.getMetrics");
    return (metrics.find(({ name }) => name === "TaskDuration")?.value ?? 0) * 1000;
  }

  private painted(): Promise<void> {
    return this.page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))),
    );
  }
}

const ms = (time: number) => `${time.toFixed(time < 100 ? 1 : 0)} ms`;
const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? Number.NaN;
