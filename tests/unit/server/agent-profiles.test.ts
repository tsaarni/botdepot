/** Unit tests for capability-driven agent profile resolution. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type * as acp from "@agentclientprotocol/sdk/unstable";
import { resolveAgentProfile } from "../../../src/server/agent-profiles.ts";

describe("resolveAgentProfile", () => {
  it("selects the antigravity profile when systemPrompt.append capability is advertised", () => {
    const init = {
      protocolVersion: 1,
      agentCapabilities: {
        _meta: { antigravity: { systemPrompt: { append: true } } },
      },
    } as unknown as acp.InitializeResponse;

    const profile = resolveAgentProfile(init, "agy");
    assert.equal(profile.id, "antigravity");
    assert.equal(profile.orientation, "meta");
    assert.deepEqual(profile.sessionNewMeta?.("hello"), {
      antigravity: { systemPrompt: { append: "hello" } },
    });
  });

  it("falls back to the generic profile for agents without systemPrompt.append", () => {
    const init = {
      protocolVersion: 1,
      agentCapabilities: {},
    } as unknown as acp.InitializeResponse;

    const profile = resolveAgentProfile(init, "kiro-cli");
    assert.equal(profile.id, "generic");
    assert.equal(profile.orientation, "first-prompt");
    assert.equal(profile.sessionNewMeta, undefined);
  });
});
