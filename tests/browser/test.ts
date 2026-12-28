/**
 * The Playwright `test` for browser tests: logged in through the token link, with CSS animations
 * and transitions turned off. Also calls the tools of an agent.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { type BrowserContext, test as base } from "@playwright/test";

/** This run's test server config dir, where `attach` finds its `server.json` (see `scripts/test-server.ts`). */
export const testConfigDir = path.join(
  process.cwd(),
  ".cache",
  "test-run",
  process.env.BOTDEPOT_TEST_PORT ?? "",
  "config",
);

/** Posts `body` to the server as the agent of `sessionId` does. */
function postAsAgent(sessionId: string, route: string, body: unknown): Promise<Response> {
  const { url, token } = JSON.parse(
    readFileSync(path.join(testConfigDir, "server.json"), "utf8"),
  ) as { url: string; token: string };
  return fetch(`${url}${route}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "x-botdepot-session": sessionId,
    },
    body: JSON.stringify(body),
  });
}

/** Reaches BotDepot's MCP server as a real agent does, so the session shows no warning about it. */
export async function reachMcpServer(sessionId: string): Promise<void> {
  const response = await postAsAgent(sessionId, "/api/mcp", {
    jsonrpc: "2.0",
    id: 1,
    method: "ping",
  });
  if (!response.ok) throw new Error(`The MCP server answered ${response.status}`);
}

/** Calls a BotDepot tool as the agent of `sessionId` does. Fails when the server refuses the request. */
export async function callTool(
  sessionId: string,
  name: string,
  input: Record<string, unknown>,
): Promise<{ text: string; isError?: boolean }> {
  const response = await postAsAgent(sessionId, `/api/tools/${name}`, input);
  if (!response.ok) throw new Error(`${name} answered ${response.status}`);
  return (await response.json()) as { text: string; isError?: boolean };
}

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

/** Logs the pages of `context` in to the test server, which its `baseURL` names. */
export async function logIn(context: BrowserContext): Promise<void> {
  // The context's requests share its cookies, so this sets the login cookie for its pages.
  const { token } = JSON.parse(readFileSync(path.join(testConfigDir, "server.json"), "utf8"));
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

export const test = base.extend({
  context: async ({ context }, use) => {
    await logIn(context);
    await stopMotion(context);
    await use(context);
  },
});
