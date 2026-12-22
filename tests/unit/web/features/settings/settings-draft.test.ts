/** Unit tests for the settings page's form state conversion. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Settings } from "../../../../../src/protocol/rest-api.ts";
import {
  draftFromSettings,
  isLoopbackAddress,
  moveItem,
  parseEnv,
  settingsFromDraft,
  splitArgs,
} from "../../../../../src/web/features/settings/settings-draft.ts";

describe("splitArgs", () => {
  it("splits on whitespace and keeps quoted spaces", () => {
    assert.deepEqual(splitArgs(`acp  --name 'two words' "a \\"b\\"" c\\ d ''`), [
      "acp",
      "--name",
      "two words",
      'a "b"',
      "c d",
      "",
    ]);
  });

  it("rejects an unclosed quote", () => {
    assert.throws(() => splitArgs("acp 'open"), /unclosed/);
  });
});

describe("parseEnv", () => {
  it("reads NAME=value lines, keeping = in values", () => {
    assert.deepEqual(parseEnv("A=1\n\nB = x=y\n", "goose"), { A: "1", B: " x=y" });
  });

  it("rejects a line without a name", () => {
    assert.throws(() => parseEnv("=1", "goose"), /goose/);
    assert.throws(() => parseEnv("JUSTNAME", "goose"), /NAME=value/);
  });
});

describe("settings draft", () => {
  it("round-trips settings, leaving unset fields out", () => {
    const settings: Settings = {
      agents: [
        { id: "claude" },
        {
          id: "goose",
          name: "Goose",
          command: "~/bin/goose",
          args: ["acp", "--title", "my agent"],
          env: { A: "1", B: "two words" },
        },
      ],
      prompts: { instructions: { enabled: false, additions: "Mine." } },
      tools: "cli",
      launch: false,
      ui: { colorScheme: "dark", lineEditing: "browser", workSteps: "folded" },
      teamChat: { posts: 40, minutes: 0 },
      listen: { address: "0.0.0.0:5174", insecure: true },
      authToken: "abcdefghijklmnop",
    };
    assert.deepEqual(settingsFromDraft(draftFromSettings(settings)), settings);
  });

  it("treats blank fields as not set", () => {
    const draft = draftFromSettings({
      agents: [{ id: "kiro" }],
      prompts: { instructions: { enabled: true, additions: "Mine." } },
      tools: "mcp",
      launch: true,
      ui: { colorScheme: "system", lineEditing: "readline", workSteps: "steps" },
      teamChat: { posts: 16, minutes: 30 },
      listen: { insecure: false },
    });
    draft.agents[0].name = "  ";
    draft.instructionsAdditions = " \n";
    draft.listenAddress = " ";
    assert.deepEqual(settingsFromDraft(draft), {
      agents: [{ id: "kiro" }],
      prompts: { instructions: { enabled: true } },
      tools: "mcp",
      launch: true,
      ui: { colorScheme: "system", lineEditing: "readline", workSteps: "steps" },
      teamChat: { posts: 16, minutes: 30 },
      listen: { insecure: false },
    });
  });
});

describe("settingsFromDraft team chat limits", () => {
  it("rejects a limit that is blank or not a whole number", () => {
    const draft = draftFromSettings({
      agents: [],
      prompts: { instructions: { enabled: true } },
      tools: "mcp",
      launch: true,
      ui: { colorScheme: "system", lineEditing: "readline", workSteps: "steps" },
      teamChat: { posts: 16, minutes: 30 },
      listen: { insecure: true },
    });
    for (const value of ["", "1.5", "-1", "ten", "9".repeat(20)]) {
      assert.throws(() => settingsFromDraft({ ...draft, teamChatPosts: value }), /whole number/);
    }
  });
});

describe("isLoopbackAddress", () => {
  it("treats the default and loopback hosts as local", () => {
    for (const a of ["", "127.0.0.1", "127.0.0.1:5173", "localhost:8080", "[::1]:5173", "::1"]) {
      assert.equal(isLoopbackAddress(a), true, a);
    }
  });

  it("treats wildcard and network hosts as reachable from the network", () => {
    for (const a of ["0.0.0.0", "0.0.0.0:5173", "192.168.1.10:5173", "[::]:5173", "::"]) {
      assert.equal(isLoopbackAddress(a), false, a);
    }
  });
});

describe("moveItem", () => {
  it("moves an item up or down and clamps the target", () => {
    assert.deepEqual(moveItem(["a", "b", "c"], 2, 0), ["c", "a", "b"]);
    assert.deepEqual(moveItem(["a", "b", "c"], 0, 2), ["b", "c", "a"]);
    assert.deepEqual(moveItem(["a", "b", "c"], 0, -1), ["a", "b", "c"]);
    assert.deepEqual(moveItem(["a", "b", "c"], 2, 9), ["a", "b", "c"]);
  });
});
