/** Playwright configuration for browser tests against an isolated local Vite server on a free port. */
import { execFileSync } from "node:child_process";
import { defineConfig, devices } from "@playwright/test";

/** Ask the OS for a free loopback port, so a leftover test server never blocks a new run. */
function freePort(): string {
  return execFileSync(process.execPath, [
    "-e",
    "const s=require('node:net').createServer().listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})",
  ]).toString();
}

// The main process picks the port; workers and the web server inherit it.
process.env.BOTDEPOT_TEST_PORT ||= freePort();
const baseURL = `http://127.0.0.1:${process.env.BOTDEPOT_TEST_PORT}`;

export default defineConfig({
  testDir: "tests/browser",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  // Fail fast: a hung test fails in seconds, and the run stops at the first failure.
  timeout: 15_000,
  expect: { timeout: 5_000 },
  maxFailures: 1,
  use: { baseURL, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "node tests/harness/test-server.ts",
    url: baseURL,
    reuseExistingServer: false,
    // SIGTERM lets the server remove its `.cache/test-run/<port>`; without it Playwright sends
    // SIGKILL, and the next run removes the dir instead.
    gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
  },
});
