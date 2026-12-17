/**
 * The Playwright `test` for browser tests: logged in through the token link, with CSS animations
 * and transitions turned off.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { test as base } from "@playwright/test";

/** This run's test server config dir, where `attach` finds its `server.json` (see `scripts/test-server.ts`). */
export const testConfigDir = path.join(
  process.cwd(),
  ".cache",
  "test-run",
  process.env.BOTDEPOT_TEST_PORT ?? "",
  "config",
);

/**
 * Playwright waits for an element to stop moving before it clicks, so each menu's open animation
 * would add a wait to every click inside it.
 */
const STILL_CSS = `*, *::before, *::after {
  animation-duration: 0s !important;
  animation-delay: 0s !important;
  transition-duration: 0s !important;
  transition-delay: 0s !important;
}`;

export const test = base.extend({
  context: async ({ context }, use) => {
    // The context's requests share its cookies, so this sets the login cookie for its pages.
    const { token } = JSON.parse(readFileSync(path.join(testConfigDir, "server.json"), "utf8"));
    const login = await context.request.get(`/?token=${encodeURIComponent(token)}`, {
      headers: { accept: "text/html" },
      maxRedirects: 0,
    });
    if (login.status() !== 303) throw new Error(`Login link answered ${login.status()}`);
    await context.addInitScript((css) => {
      document.addEventListener("DOMContentLoaded", () => {
        const style = document.createElement("style");
        style.textContent = css;
        document.head.append(style);
      });
    }, STILL_CSS);
    await use(context);
  },
});
