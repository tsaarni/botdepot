/** Unit tests for the GitHub Copilot CLI extension (`docs/acp-capabilities-copilot.md`). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type * as acp from "@agentclientprotocol/sdk/unstable";
import { copilotExtension } from "../../../src/server/copilot-extension.ts";

const initResponse = {
  protocolVersion: 1,
  agentCapabilities: { loadSession: true },
  agentInfo: { name: "Copilot", title: "Copilot", version: "1.0.122" },
} as unknown as acp.InitializeResponse;

const conn = { request: async () => ({}) as never };

function chunk(text: string, messageId?: string): acp.SessionUpdate {
  return {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text },
    ...(messageId ? { messageId } : {}),
  } as acp.SessionUpdate;
}

describe("copilotExtension", () => {
  const hooks = copilotExtension.open(initResponse, conn);

  it("turns `Info:` chunks without a messageId into notices", () => {
    assert.deepEqual(hooks.sessionUpdate?.("s1", chunk("Info: /home/u/plan.md\n")), [
      { type: "notice", severity: "info", message: "/home/u/plan.md" },
    ]);
  });

  it("drops the cancellation notice and empty notices", () => {
    assert.deepEqual(hooks.sessionUpdate?.("s1", chunk("Info: Operation cancelled by user")), []);
    assert.deepEqual(hooks.sessionUpdate?.("s1", chunk("Info:   ")), []);
  });

  it("leaves replies, slash command output, and other updates to ACP", () => {
    assert.equal(hooks.sessionUpdate?.("s1", chunk("Info: not a notice", "m1")), undefined);
    assert.equal(hooks.sessionUpdate?.("s1", chunk("Session Usage\n\nChanges: +0 -0")), undefined);
    assert.equal(
      hooks.sessionUpdate?.("s1", {
        sessionUpdate: "agent_message_chunk",
        content: { type: "image", data: "", mimeType: "image/png" },
      } as acp.SessionUpdate),
      undefined,
    );
    assert.equal(
      hooks.sessionUpdate?.("s1", {
        sessionUpdate: "session_info_update",
        title: "Probe five",
      } as acp.SessionUpdate),
      undefined,
    );
  });
});
