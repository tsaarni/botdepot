/**
 * `pnpm ui-probe`: runs a snippet of Playwright code from stdin against the web UI and a mock agent,
 * and reports what it saw in a few lines. `HELP` lists what a snippet can use. Each run has its own
 * server and agent, so it never touches `pnpm dev` or its sessions.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  type Browser,
  chromium,
  expect,
  type Locator,
  type Page,
  type PageScreenshotOptions,
} from "@playwright/test";
import { attachMockAgent, UiClient } from "../tests/mock-agent/presets.ts";
import type { MockStep } from "../tests/mock-agent/turn-plans.ts";

/** Where pictures go, from the project. */
const folder = path.join(".cache", "ui-probe");

const HELP = `Usage: pnpm ui-probe [--url <address or HTML file>] <<'E'
         <JavaScript with top-level await>
         E

A snippet can use:
  page, expect             Playwright's own. The page shows a new session of the mock agent, in
                           the light theme and 1280 pixels wide.
  agent.turn(what, prompt?)  Make the mock agent play a turn, until it ends or waits for the user.
                           what: a mock command such as "/diff" ("/help" lists them), or a list of
                           MockStep (tests/mock-agent/turn-plans.ts), such as
                             { type: "message", text: "Half a reply" }
                             { type: "await-steer" }    stays in the middle of the turn
                             { type: "permission", title: "Run it", command: "ls", allowAlways: true }
  agent.tool(name, input)  Call a BotDepot tool as the agent, such as submit_diagram.
  look(locator, styles?)   Print the place and size of what matches, and the CSS styles named.
  screenshot(target, options)  Like Playwright's target.screenshot(options), where target is the page
                           or a locator, and it waits until the page is still. A relative path is
                           in ${folder}. It also takes lists, for one picture of all:
                             colorSchemes: ["light", "dark"], widths: [1280, 390]
  console.log              Print anything else.

With --url there is no server and no agent. Console errors, failed requests, and content wider than
the window are always reported.
`;

const dir = path.resolve(folder);
const HEIGHT = 800;
/** The time a whole snippet has, in milliseconds. */
const LIMIT = 60_000;
/** The most of the page's outline that a failure prints, in characters. */
const MAX_OUTLINE = 2500;

/** Playwright's options, and lists that make one picture of several. */
interface ScreenshotOptions extends PageScreenshotOptions {
  path: string;
  colorSchemes?: ("light" | "dark")[];
  /** Widths of the window, in pixels. */
  widths?: number[];
}

/** What must be stopped or removed when the run ends, the last first. */
const cleanups: (() => unknown)[] = [];
/** What went wrong in the page, without repeats. */
const problems = new Set<string>();

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { help: { type: "boolean", default: false }, url: { type: "string" } },
});

/** The code from stdin, or undefined when there is none or help is asked for. */
async function readCode(): Promise<string | undefined> {
  if (values.help || positionals.length > 0 || process.stdin.isTTY) return undefined;
  return (await text(process.stdin)).trim() || undefined;
}

async function cleanUp(): Promise<void> {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
}

/** Runs the snippet and prints the report. Returns whether it reached its end. */
async function run(code: string, url?: string): Promise<boolean> {
  const [browser, app] = await Promise.all([launchBrowser(), url ? undefined : startApp()]);
  const context = await browser.newContext({
    ...(app ? { baseURL: app.baseUrl } : {}),
    viewport: { width: 1280, height: HEIGHT },
    colorScheme: "light",
  });
  context.setDefaultTimeout(5000);
  // The first load builds the app, which is slow while the computer is busy.
  context.setDefaultNavigationTimeout(30_000);
  await app?.prepare(context);
  const page = await context.newPage();
  watch(page);
  await page.goto(app?.sessionUrl ?? addressOf(url ?? ""));
  await settle(page);

  const tools = {
    page,
    expect,
    agent: app && {
      ...app.agent,
      turn: async (...turn: Parameters<typeof app.agent.turn>) => {
        await app.agent.turn(...turn);
        await settle(page);
      },
    },
    look: (locator: Locator, styles: string[] = []) => look(page, locator, styles),
    screenshot: (target: Page | Locator, options: ScreenshotOptions) =>
      screenshot(browser, page, target, options),
  };
  try {
    await compile(code, Object.keys(tools))(...Object.values(tools));
    await checkWidth(page);
  } catch (error) {
    await explain(error, code, page);
    return false;
  } finally {
    for (const problem of problems) console.log(`PROBLEM: ${problem}`);
  }
  if (!problems.size) console.log("No console errors, failed requests, or overflow.");
  return true;
}

type Run = (...values: unknown[]) => Promise<void>;

function compile(code: string, names: string[]): Run {
  const AsyncFunction = (async () => {}).constructor as new (...parts: string[]) => Run;
  return new AsyncFunction(...names, `${code}\n//# sourceURL=snippet`);
}

/** Prints the error of a snippet, the line it is from, and what the page showed. */
async function explain(error: unknown, code: string, page: Page): Promise<void> {
  const { message, stack = "" } = error instanceof Error ? error : new Error(String(error));
  // The function that holds the snippet has two lines before it.
  const line = Number(/snippet:(\d+)/.exec(stack)?.[1] ?? 0) - 2;
  const source = code.split("\n")[line - 1]?.trim();
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Playwright colors its messages.
  const plain = message.replace(/\u001b\[\d+m/g, "");
  // Without the class names of the elements it lists, which Playwright may have cut with "…".
  console.log(`FAILED: ${plain.replace(/ class="[^"…]*["…]/g, "").trim()}`);
  if (source) console.log(`At line ${line}: ${source}`);
  const file = path.join(dir, "failed.png");
  await page.screenshot({ path: file }).catch(() => {});
  const outline = await page
    .locator("body")
    .ariaSnapshot()
    .catch(() => "");
  console.log(`The page, also in ${path.relative(process.cwd(), file)}:`);
  console.log(outline.length > MAX_OUTLINE ? `${outline.slice(0, MAX_OUTLINE)}\n… (cut)` : outline);
}

async function launchBrowser(): Promise<Browser> {
  const browser = await chromium.launch();
  cleanups.push(() => browser.close());
  return browser;
}

const addressOf = (url: string) =>
  /^[a-z]+:\/\//i.test(url) ? url : pathToFileURL(path.resolve(url)).href;

function watch(page: Page): void {
  page.on("pageerror", (error) => problems.add(`page error: ${error.message}`));
  page.on("console", (message) => {
    // A failed request is reported with its address below.
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource"))
      problems.add(`console: ${message.text().slice(0, 300)}`);
  });
  page.on("requestfailed", (request) => {
    const reason = request.failure()?.errorText ?? "";
    // The page itself gives up requests when it leaves or no longer needs them.
    if (reason !== "net::ERR_ABORTED") problems.add(`request: ${reason} ${request.url()}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400) problems.add(`request: ${response.status()} ${response.url()}`);
  });
}

/** Waits until the fonts are there and nothing changed for a moment, or two seconds have passed. */
async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) => {
      const done = () => {
        observer.disconnect();
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      };
      let quiet = setTimeout(done, 200);
      const observer = new MutationObserver(() => {
        clearTimeout(quiet);
        quiet = setTimeout(done, 200);
      });
      observer.observe(document, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      setTimeout(done, 2000);
    });
  });
}

async function checkWidth(page: Page): Promise<void> {
  const { content, view } = await page.evaluate(() => ({
    content: document.documentElement.scrollWidth,
    view: window.innerWidth,
  }));
  if (content > view) problems.add(`overflow: the page is ${content} px wide in ${view} px`);
}

async function look(page: Page, locator: Locator, styles: string[]): Promise<void> {
  await settle(page);
  const found = await locator.evaluateAll(
    (elements, names) =>
      elements.map((element) => {
        const box = element.getBoundingClientRect();
        const css = getComputedStyle(element);
        const [x, y, w, h] = [box.x, box.y, box.width, box.height].map((v) => +v.toFixed(1));
        const values = names.map((name) => `${name}: ${css.getPropertyValue(name) || "unknown"}`);
        const size = w || h ? `${w}×${h} at ${x},${y}` : "not shown";
        return [size, ...values].join("; ");
      }),
    styles.map((name) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)),
  );
  const most = 8;
  if (!found.length) throw new Error(`look: nothing matches ${locator}`);
  for (const line of found.slice(0, most)) console.log(`${locator}: ${line}`);
  if (found.length > most) console.log(`${locator}: and ${found.length - most} more`);
}

interface Picture {
  label: string;
  png: Buffer;
}

/** Takes a picture of `target`, one part for each color scheme and width, and prints its path. */
async function screenshot(
  browser: Browser,
  page: Page,
  target: Page | Locator,
  { path: name, colorSchemes = [], widths = [], ...options }: ScreenshotOptions,
): Promise<void> {
  if (!name) throw new Error('screenshot: give a path, such as { path: "menu.png" }');
  const file = path.resolve(dir, name);
  const viewport = page.viewportSize() ?? { width: 1280, height: HEIGHT };
  const pictures: Picture[] = [];
  // Scheme by scheme, so that a wide and a narrow window share a row.
  for (const colorScheme of colorSchemes.length ? colorSchemes : [undefined])
    for (const width of widths.length ? widths : [viewport.width]) {
      await page.setViewportSize({ width, height: viewport.height });
      if (colorScheme) await page.emulateMedia({ colorScheme });
      await settle(page);
      await checkWidth(page);
      const png = await target.screenshot(options);
      const label = [colorScheme, widths.length && `${width} px`].filter(Boolean).join(", ");
      pictures.push({ label, png });
    }
  await page.setViewportSize(viewport);
  if (colorSchemes.length) await page.emulateMedia({ colorScheme: "light" });

  const [only] = pictures;
  const png = pictures.length === 1 && only ? only.png : await joined(browser, pictures);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, png);
  console.log(`Saved ${path.relative(process.cwd(), file)}`);
}

/** The pictures with their labels in one, beside each other while they fit in 1720 pixels. */
async function joined(browser: Browser, pictures: Picture[]): Promise<Buffer> {
  const page = await browser.newPage({ viewport: { width: 1720, height: 100 } });
  try {
    const figures = pictures.map(
      ({ label, png }) =>
        `<figure><figcaption>${label}</figcaption><img src="data:image/png;base64,${png.toString("base64")}"></figure>`,
    );
    await page.setContent(
      `<style>body{margin:0;width:max-content;max-width:1720px;display:flex;flex-wrap:wrap;gap:16px;padding:12px;box-sizing:border-box;background:#888;font:600 14px system-ui;color:#fff}figure{margin:0}figcaption{margin-bottom:6px}img{display:block;max-width:1696px}</style>${figures.join("")}`,
    );
    return await page.locator("body").screenshot();
  } finally {
    await page.close();
  }
}

/** Starts a test server, and a session of the mock agent in it. */
async function startApp() {
  const port = await freePort();
  // The test server and the helpers of the browser tests find each other by it.
  process.env.BOTDEPOT_TEST_PORT = String(port);
  const { callTool, logIn, reachMcpServer, stopMotion, testConfigDir } = await import(
    "../tests/browser/test.ts"
  );
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ["scripts/test-server.ts"], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  cleanups.push(() => stop(server));
  let log = "";
  for (const stream of [server.stdout, server.stderr])
    stream.on("data", (chunk: Buffer) => {
      log += chunk;
    });
  while (!(await answers(baseUrl))) {
    if (server.exitCode !== null) throw new Error(`The test server did not start:\n${log}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  const stepsDir = mkdtempSync(path.join(os.tmpdir(), "botdepot-ui-probe-"));
  cleanups.push(() => rmSync(stepsDir, { recursive: true, force: true }));
  const stepsFile = path.join(stepsDir, "steps.json");
  const mock = await attachMockAgent({
    configDir: testConfigDir,
    agentArgs: ["--steps", stepsFile],
  });
  cleanups.push(() => stop(mock.child));
  const client = await UiClient.connect(mock.sessionId, testConfigDir);
  cleanups.push(() => client.close());
  await client.waitForStatus("idle");
  await reachMcpServer(mock.sessionId);

  return {
    baseUrl,
    sessionUrl: mock.url,
    async prepare(context: Parameters<typeof logIn>[0]) {
      await logIn(context);
      await stopMotion(context);
    },
    agent: {
      async turn(what: string | MockStep[], prompt = "Go on"): Promise<void> {
        const steps = typeof what === "string" ? null : what;
        writeFileSync(stepsFile, JSON.stringify(steps));
        client.prompt(typeof what === "string" ? what : prompt);
        const end = Date.now() + 15_000;
        while (existsSync(stepsFile)) {
          if (Date.now() > end) throw new Error("agent.turn: the turn neither ended nor waited");
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      },
      async tool(name: string, input: Record<string, unknown>): Promise<string> {
        const { text: answer, isError } = await callTool(mock.sessionId, name, input);
        if (isError) throw new Error(`${name}: ${answer}`);
        return answer;
      },
    },
  };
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

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => resolve(typeof address === "object" && address ? address.port : 0));
    });
  });
}

const code = await readCode();
if (!code) {
  console.log(HELP);
  process.exit(values.help ? 0 : 2);
}
mkdirSync(dir, { recursive: true });

for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => void cleanUp().finally(() => process.exit(130)));
const limit = setTimeout(() => {
  console.log(`FAILED: the run took over ${LIMIT / 1000} seconds.`);
  void cleanUp().finally(() => process.exit(1));
}, LIMIT);
try {
  process.exitCode = (await run(code, values.url)) ? 0 : 1;
} finally {
  clearTimeout(limit);
  await cleanUp();
}
