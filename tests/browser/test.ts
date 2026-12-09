/** The Playwright `test` for browser tests, with CSS animations and transitions turned off. */
import { test as base } from "@playwright/test";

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
