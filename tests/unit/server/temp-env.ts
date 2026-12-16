/** Run test code with an environment variable pointing at a temporary directory. */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** Run `body` with env `name` set to a fresh temporary directory, then restore `name` and remove the directory. */
export async function withTempEnvDir(name: string, body: () => unknown): Promise<void> {
  const prev = process.env[name];
  const dir = mkdtempSync(path.join(os.tmpdir(), "botdepot-test-"));
  process.env[name] = dir;
  try {
    await body();
  } finally {
    if (prev === undefined) delete process.env[name];
    else process.env[name] = prev;
    rmSync(dir, { recursive: true, force: true });
  }
}
