/** Unit tests for the GitHub Copilot CLI extension (`docs/acp-capabilities-copilot.md`). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type * as acp from "@agentclientprotocol/sdk/unstable";
import { copilotExtension } from "../../../../src/server/agent/copilot-extension.ts";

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

  it("hides autopilot `Task completion` and its summary when the turn already replied", () => {
    const h = copilotExtension.open(initResponse, conn);
    const tc = (toolCallId: string, title: string, kind: "other" | "execute" = "other") =>
      ({
        sessionUpdate: "tool_call",
        toolCallId,
        title,
        kind,
        status: "pending",
      }) as acp.SessionUpdate;
    const tcu = (toolCallId: string, status: "in_progress" | "completed" = "completed") =>
      ({
        sessionUpdate: "tool_call_update",
        toolCallId,
        status,
      }) as acp.SessionUpdate;

    // Reply (with diagram), optional trailing thought, then Task completion + echoed summary.
    assert.equal(
      h.sessionUpdate?.("s1", chunk('Here it is.\n\n<Diagram id="x" />', "m1")),
      undefined,
    );
    assert.equal(
      h.sessionUpdate?.("s1", {
        sessionUpdate: "agent_thought_chunk",
        content: { type: "text", text: "Calling task_complete." },
      } as acp.SessionUpdate),
      undefined,
    );
    assert.deepEqual(h.sessionUpdate?.("s1", tc("tc1", "Task completion")), []);
    assert.deepEqual(h.sessionUpdate?.("s1", tcu("tc1", "completed")), []);
    assert.deepEqual(h.sessionUpdate?.("s1", chunk("Summary of diagram.", "m2")), []);

    // Next turn resets cleanly so a direct reply passes through.
    h.endTurn?.("s1");
    assert.equal(h.sessionUpdate?.("s1", chunk("Next turn reply.", "m3")), undefined);
  });

  it("keeps the post-`Task completion` summary when no reply preceded it", () => {
    const h = copilotExtension.open(initResponse, conn);
    const tc = (toolCallId: string, title: string, kind: "other" | "execute" = "other") =>
      ({
        sessionUpdate: "tool_call",
        toolCallId,
        title,
        kind,
        status: "pending",
      }) as acp.SessionUpdate;
    const tcu = (toolCallId: string) =>
      ({
        sessionUpdate: "tool_call_update",
        toolCallId,
        status: "completed",
      }) as acp.SessionUpdate;

    // Earlier narration before a real tool call does not count as the turn's final reply.
    assert.equal(h.sessionUpdate?.("s1", chunk("Running tests...", "m1")), undefined);
    assert.equal(h.sessionUpdate?.("s1", tc("sh1", "npm test", "execute")), undefined);
    assert.equal(h.sessionUpdate?.("s1", tcu("sh1")), undefined);
    assert.deepEqual(h.sessionUpdate?.("s1", tc("tc1", "Task completion")), []);
    assert.deepEqual(h.sessionUpdate?.("s1", tcu("tc1")), []);
    assert.equal(h.sessionUpdate?.("s1", chunk("All tests pass.", "m2")), undefined);
  });
});

describe("copilotExtension sub-agents", () => {
  it("drops a sub-agent's replies and thoughts and keeps this agent's own", () => {
    const h = copilotExtension.open(initResponse, conn);
    const sub = { _meta: { "github.com/copilot": { agentId: "a1" } } };
    assert.deepEqual(h.sessionUpdate?.("s1", { ...chunk("capture-probe"), ...sub }), []);
    assert.deepEqual(
      h.sessionUpdate?.("s1", {
        sessionUpdate: "agent_thought_chunk",
        content: { type: "text", text: "Running it" },
        ...sub,
      } as acp.SessionUpdate),
      [],
    );
    assert.equal(h.sessionUpdate?.("s1", chunk("The output was `capture-probe`.")), undefined);
  });
});

describe("copilotExtension permission requests", () => {
  it("names the MCP server from the tool call the request gates", () => {
    const h = copilotExtension.open(initResponse, conn);
    const ask = (toolCallId: string, title: string) =>
      h.permissionPrompt?.({
        sessionId: "s1",
        toolCall: { toolCallId, title },
        options: [],
      } as acp.RequestPermissionRequest);
    const call = (toolCallId: string, title: string) =>
      h.sessionUpdate?.("s1", {
        sessionUpdate: "tool_call",
        toolCallId,
        title,
      } as acp.SessionUpdate);
    call("c1", "my-files-submit_file");
    assert.deepEqual(ask("c1", "submit_file"), {
      mcpTool: { server: "my-files", name: "submit_file" },
    });
    call("c2", "Editing a.ts");
    assert.deepEqual(ask("c2", "Edit file"), {});
    assert.deepEqual(ask("unknown", "submit_file"), {});
  });
});
