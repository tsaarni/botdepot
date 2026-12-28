/** Gets a Playwright browser ready for a test server: logged in, and without CSS motion. */
import type { BrowserContext } from "@playwright/test";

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

/** Logs the pages of `context` in to the server that its `baseURL` names. */
export async function logIn(context: BrowserContext, token: string): Promise<void> {
  // The context's requests share its cookies, so this sets the login cookie for its pages.
  const login = await context.request.get(`/?token=${encodeURIComponent(token)}`, {
    maxRedirects: 0,
  });
  if (login.status() !== 303) throw new Error(`Login link answered ${login.status()}`);
}

/** Turns CSS animations and transitions off in the pages of `context`. */
export async function stopMotion(context: BrowserContext): Promise<void> {
  await context.addInitScript((css) => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = css;
      document.head.append(style);
    });
  }, STILL_CSS);
}
