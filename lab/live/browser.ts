/** The browser of the lab: opens pages, notes what goes wrong in them, and takes pictures. */
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Locator,
  type Page,
  type PageScreenshotOptions,
} from "@playwright/test";
import { logIn, stopMotion } from "../../tests/harness/login.ts";
import type { ServerAccess } from "../../tests/harness/server-access.ts";

const VIEWPORT = { width: 1280, height: 800 };
/** The most of a page's outline that is printed, in characters. */
const MAX_OUTLINE = 2500;

/** Playwright's options, and lists that make one picture of several. */
export interface PictureOptions extends Omit<PageScreenshotOptions, "path"> {
  colorSchemes?: ("light" | "dark")[];
  /** Widths of the window, in pixels. */
  widths?: number[];
}

export class LabBrowser {
  /** What went wrong in the pages, without repeats. */
  readonly problems = new Set<string>();
  /** The page opened last. */
  lastPage: Page | undefined;
  private readonly browser: Browser;
  /** One for each server, and `undefined` for pages of no server, since a login is for one server. */
  private readonly contexts = new Map<ServerAccess | undefined, Promise<BrowserContext>>();

  private constructor(browser: Browser) {
    this.browser = browser;
  }

  static async launch(): Promise<LabBrowser> {
    // On a signal Playwright would end the process, before the lab has stopped its servers.
    const signals = { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false };
    return new LabBrowser(await chromium.launch(signals));
  }

  /** Opens `url` in a new page, logged in to `server`. */
  async open(url: string, server?: ServerAccess): Promise<Page> {
    let context = this.contexts.get(server);
    if (!context) {
      context = this.newContext(server);
      this.contexts.set(server, context);
    }
    const page = await (await context).newPage();
    this.lastPage = page;
    this.watch(page);
    await page.goto(url);
    await settle(page);
    return page;
  }

  /** Takes a picture of `target`, one part for each color scheme and width. */
  async screenshot(
    target: Page | Locator,
    { colorSchemes = [], widths = [], ...options }: PictureOptions,
  ): Promise<Buffer> {
    const page = pageOf(target);
    const viewport = page.viewportSize() ?? VIEWPORT;
    const pictures: Picture[] = [];
    // Scheme by scheme, so that a wide and a narrow window share a row.
    for (const colorScheme of colorSchemes.length ? colorSchemes : [undefined])
      for (const width of widths.length ? widths : [viewport.width]) {
        await page.setViewportSize({ width, height: viewport.height });
        if (colorScheme) await page.emulateMedia({ colorScheme });
        await settle(page);
        await this.checkWidth(page);
        const png = await target.screenshot(options);
        const label = [colorScheme, widths.length && `${width} px`].filter(Boolean).join(", ");
        pictures.push({ label, png });
      }
    await page.setViewportSize(viewport);
    if (colorSchemes.length) await page.emulateMedia({ colorScheme: "light" });
    const [only] = pictures;
    return pictures.length === 1 && only ? only.png : this.joined(pictures);
  }

  /** Notes a page that is wider than its window. */
  async checkWidth(page: Page): Promise<void> {
    const { content, view } = await page.evaluate(() => ({
      content: document.documentElement.scrollWidth,
      view: window.innerWidth,
    }));
    if (content > view) this.problems.add(`overflow: a page is ${content} px wide in ${view} px`);
  }

  close(): Promise<void> {
    return this.browser.close();
  }

  private async newContext(server?: ServerAccess): Promise<BrowserContext> {
    const context = await this.browser.newContext({
      ...(server && { baseURL: server.url }),
      viewport: VIEWPORT,
      colorScheme: "light",
    });
    context.setDefaultTimeout(5000);
    // The first load builds the app, which is slow while the computer is busy.
    context.setDefaultNavigationTimeout(30_000);
    if (server) {
      await logIn(context, server.token);
      await stopMotion(context);
    }
    return context;
  }

  private watch(page: Page): void {
    const { problems } = this;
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

  /** The pictures with their labels in one, beside each other while they fit in 1720 pixels. */
  private async joined(pictures: Picture[]): Promise<Buffer> {
    const page = await this.browser.newPage({ viewport: { width: 1720, height: 100 } });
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
}

interface Picture {
  label: string;
  png: Buffer;
}

export const isPage = (target: Page | Locator): target is Page => "goto" in target;
const pageOf = (target: Page | Locator): Page => (isPage(target) ? target : target.page());

/** What a page shows, as text: the roles and names that `getByRole` finds. */
export async function outlineOf(page: Page): Promise<string> {
  const outline = await page.locator("body").ariaSnapshot();
  return outline.length > MAX_OUTLINE ? `${outline.slice(0, MAX_OUTLINE)}\n… (cut)` : outline;
}

/** Waits until the fonts are there and nothing changed for a moment, or two seconds have passed. */
export async function settle(page: Page): Promise<void> {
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
