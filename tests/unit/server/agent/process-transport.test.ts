/** Unit tests for how an agent process the server runs reports its end. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ProcessAgentTransport } from "../../../../src/server/agent/process-transport.ts";

/** The failure messages of `command` run to its end. */
function failuresOf(command: string, args: string[]): Promise<string[]> {
  return new Promise((resolve) => {
    const failures: string[] = [];
    const spec = { command, args, cwd: "/", env: process.env };
    new ProcessAgentTransport(spec, (message) => failures.push(message)).setCallbacks({
      onClosed: () => resolve(failures),
    });
  });
}

describe("ProcessAgentTransport", () => {
  it("explains a failed agent with its last stderr lines, and says nothing of a normal end", async () => {
    assert.deepEqual(await failuresOf("sh", ["-c", "echo bad key >&2; exit 3"]), [
      "The agent exited with code 3.\nbad key",
    ]);
    assert.match(
      (await failuresOf("/no/such/agent", []))[0],
      /^The agent could not start: .*ENOENT/,
    );
    assert.deepEqual(await failuresOf("sh", ["-c", "exit 0"]), []);
    assert.deepEqual(await failuresOf("sh", ["-c", "kill -TERM $$"]), []);
  });
});
