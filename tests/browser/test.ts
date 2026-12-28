/**
 * The Playwright `test` for browser tests: logged in through the token link, with CSS animations
 * and transitions turned off.
 */
import path from "node:path";
import { test as base } from "@playwright/test";
import { logIn, stopMotion } from "../harness/login.ts";
import { callTool as callToolOf, serverAt } from "../harness/server-access.ts";

/** This run's test server config dir, where `attach` finds its `server.json` (see `tests/harness/test-server.ts`). */
export const testConfigDir = path.join(
  process.cwd(),
  ".cache",
  "test-run",
  process.env.BOTDEPOT_TEST_PORT ?? "",
  "config",
);

/** Calls a BotDepot tool as the agent of `sessionId` does. */
export const callTool = (sessionId: string, name: string, input: Record<string, unknown>) =>
  callToolOf(serverAt(testConfigDir), sessionId, name, input);

export const test = base.extend({
  context: async ({ context }, use) => {
    await logIn(context, serverAt(testConfigDir).token);
    await stopMotion(context);
    await use(context);
  },
});
