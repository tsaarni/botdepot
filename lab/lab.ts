/** `Lab`: tries out the current code of BotDepot from a script. `SKILL.md` says when and how. */
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, type Locator, type Page } from "@playwright/test";
import { LabBrowser, outlineOf, type PictureOptions } from "./live/browser.ts";
import { amountOf, look } from "./live/look.ts";
import type { MockSession } from "./live/mock-session.ts";
import { LabServer, type LaunchOptions, type ToolAccess } from "./live/server.ts";
import type { Session } from "./live/session.ts";
import { labDir, save } from "./save.ts";

const sessionsDir = path.join(labDir, "sessions");
/** How many sessions of real agents stay in `sessionsDir`. */
const KEPT_SESSIONS = 20;
const QUIET_LIMIT_MS = 240_000;

export interface LabOptions {
  /** How long the script may run, by default 5. Then everything stops, and the script fails. */
  minutes?: number;
  /** How agents call the tools of BotDepot, by default `mcp`. */
  tools?: ToolAccess;
}

/**
 * Starts a server and a browser when something first needs them, and stops all it started when the
 * script ends or fails. Create it with `await using`.
 */
export class Lab {
  private readonly tools: ToolAccess | undefined;
  /** Where the servers keep their sessions. */
  private readonly folder = mkdtempSync(path.join(os.tmpdir(), "botdepot-lab-state-"));
  private server: Promise<LabServer> | undefined;
  private browser: Promise<LabBrowser> | undefined;
  /** One for each session of an earlier script. */
  private readonly earlier: Promise<LabServer>[] = [];
  private readonly limit: NodeJS.Timeout;
  private closing: Promise<void> | undefined;
  /** Prints what the last page showed. Only a script that fails calls it. */
  private explain = () => {};
  private readonly onFailure = () => this.explain();
  private readonly onSignal = () => void this.stop(130);

  constructor({ minutes = 5, tools }: LabOptions = {}) {
    this.tools = tools;
    this.limit = setTimeout(() => {
      console.error(
        `The script took over ${minutes} minutes. new Lab({ minutes }) sets the limit.`,
      );
      void this.stop(1);
    }, minutes * 60_000);
    // A script that forgets `await using` and starts nothing still ends.
    this.limit.unref();
    // Stays after the lab has closed, since only then the error of the script gets here.
    process.once("uncaughtExceptionMonitor", this.onFailure);
    process.once("SIGINT", this.onSignal);
    process.once("SIGTERM", this.onSignal);
  }

  /** Launches an agent, and returns its session when it is ready: the mock, or a real one such as `claude`. */
  launch(agent: "mock", options?: LaunchOptions): Promise<MockSession>;
  launch(agent: string, options?: LaunchOptions): Promise<Session>;
  async launch(agent: string, options: LaunchOptions = {}): Promise<Session> {
    this.checkOpen();
    this.server ??= LabServer.start(path.join(this.folder, "main"), this.tools);
    const server = await this.server;
    return agent === "mock" ? server.launchMock(options) : server.launchReal(agent, options);
  }

  /** The ended session `id` of a real agent from an earlier script, to read and open. */
  async session(id: string): Promise<Session> {
    this.checkOpen();
    const kept = path.join(sessionsDir, id);
    if (!/^[\w-]+$/.test(id) || !existsSync(kept))
      throw new Error(`There is no session ${id} in ${sessionsDir}.`);
    // A copy in a server of its own, so that the order of calls does not matter.
    const stateDir = path.join(this.folder, `earlier-${this.earlier.length}`);
    cpSync(kept, path.join(stateDir, "sessions", id), { recursive: true });
    const server = LabServer.start(stateDir);
    this.earlier.push(server);
    return (await server).endedSession(id);
  }

  /**
   * Opens a session, an address, or an HTML file in a new page of 1280 × 800 pixels, light. With
   * the id of an artifact, also opens that in the session, as a click in the reply does. What an
   * HTML artifact shows is in `page.frameLocator("iframe")`.
   */
  async open(what: Session | string, artifact?: string): Promise<Page> {
    this.checkOpen();
    this.browser ??= LabBrowser.launch();
    const browser = await this.browser;
    if (typeof what === "string")
      return browser.open(
        /^[a-z]+:\/\//i.test(what) ? what : pathToFileURL(path.resolve(what)).href,
      );
    const page = await browser.open(`${what.server.url}/s/${what.id}`, what.server);
    if (artifact !== undefined) {
      const links = page.locator(`a[href*="/artifacts/${encodeURIComponent(artifact)}/data"]`);
      const ids = what.artifacts.map(({ id }) => id).join(", ") || "none";
      await expect(
        links,
        `open: no reply links the artifact "${artifact}". Artifacts: ${ids}`,
      ).not.toHaveCount(0);
      await links.last().click();
    }
    return page;
  }

  /** Prints what matters about a page, an element, a session, or a reply. */
  readonly look = look;

  /** Like Playwright's `screenshot`, also several color schemes and widths in one picture, in `.cache/lab/`. */
  async screenshot(
    target: Page | Locator,
    { path: file, ...options }: PictureOptions & { path: string },
  ): Promise<void> {
    if (!file) throw new Error('screenshot: give a path, such as { path: "menu.png" }');
    if (!this.browser) throw new Error("screenshot: open a page first");
    save(file, await (await this.browser).screenshot(target, options));
  }

  /** Waits until no agent of `sessions` works any more, for team chats, in which they wake each other. */
  async quiet(...sessions: Session[]): Promise<void> {
    const end = Date.now() + QUIET_LIMIT_MS;
    while (sessions.some((session) => !session.isQuiet())) {
      if (Date.now() > end)
        throw new Error(`quiet: the agents still work after ${QUIET_LIMIT_MS / 1000} seconds`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  /** Stops everything, once: the script can end while a signal or the time limit does it too. */
  [Symbol.asyncDispose](): Promise<void> {
    this.closing ??= this.close();
    return this.closing;
  }

  /** A script goes on for a moment while a signal or the time limit closes the lab. */
  private checkOpen(): void {
    if (this.closing) throw new Error("The lab is closed");
  }

  private async close(): Promise<void> {
    clearTimeout(this.limit);
    process.off("SIGINT", this.onSignal);
    process.off("SIGTERM", this.onSignal);
    const browser = await this.browser?.catch(() => undefined);
    if (browser) await this.closeBrowser(browser);
    const servers = await Promise.allSettled([
      ...(this.server ? [this.server] : []),
      ...this.earlier,
    ]);
    const started = servers.flatMap((one) => (one.status === "fulfilled" ? [one.value] : []));
    await Promise.all(started.map((server) => server.close()));
    const server = await this.server?.catch(() => undefined);
    if (server) keepSessions(server);
    rmSync(this.folder, { recursive: true, force: true });
  }

  private async closeBrowser(browser: LabBrowser): Promise<void> {
    const page = browser.lastPage;
    if (page && !page.isClosed())
      try {
        await browser.checkWidth(page);
        const [outline, png] = [await outlineOf(page), await page.screenshot()];
        this.explain = () => {
          console.error(`The last page showed:\n${outline}`);
          save("failed.png", png);
        };
      } catch {
        // A page that cannot tell what it shows must not hide the error of the script.
      }
    for (const problem of browser.problems) console.log(`PROBLEM: ${problem}`);
    await browser.close();
  }

  private async stop(code: number): Promise<void> {
    await this[Symbol.asyncDispose]();
    this.explain();
    process.exit(code);
  }
}

/** Keeps the sessions of real agents for `Lab.session`, and prints their ids and what they cost. */
function keepSessions({ stateDir, sessions }: LabServer): void {
  for (const session of sessions) {
    if (session.agent === "mock") continue;
    const { id, name, agent, cost } = session;
    const dir = path.join(stateDir, "sessions", id);
    // An agent that did not start may have left nothing.
    if (!existsSync(dir)) continue;
    cpSync(dir, path.join(sessionsDir, id), { recursive: true });
    const spent = cost ? amountOf(cost) : "cost not reported";
    console.log(`Session ${id} (@${name}, ${agent}): ${spent}`);
  }
  if (!existsSync(sessionsDir)) return;
  const byAge = readdirSync(sessionsDir)
    .map((id) => ({ dir: path.join(sessionsDir, id) }))
    .map(({ dir }) => ({ dir, time: statSync(dir).mtimeMs }))
    .sort((a, b) => b.time - a.time);
  for (const { dir } of byAge.slice(KEPT_SESSIONS)) rmSync(dir, { recursive: true, force: true });
}
