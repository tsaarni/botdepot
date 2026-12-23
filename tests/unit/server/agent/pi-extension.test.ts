/** Unit tests for the Pi (`@openma/pi-acp`) extension (`docs/acp-capabilities-pi.md`). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type * as acp from "@agentclientprotocol/sdk/unstable";
import { piExtension } from "../../../../src/server/agent/pi-extension.ts";

const initResponse = {
  protocolVersion: 1,
  agentCapabilities: {
    _meta: {
      pi: { version: "0.1.9" },
      jetbrains: { air: { fork: { version: 1, inclusive: true } } },
    },
  },
} as unknown as acp.InitializeResponse;

const conn = { request: async () => ({}) as never };

describe("piExtension", () => {
  it("reports steer delivery from queue snapshots and leaves other updates to ACP", () => {
    const hooks = piExtension.open(initResponse, conn);
    assert.equal(hooks.reportsSteerDelivery, true);
    assert.equal(hooks.costIsPerMessage, true);

    assert.deepEqual(
      hooks.sessionUpdate?.("s1", {
        sessionUpdate: "session_info_update",
        _meta: { pi: { event: "queue", steering: ["first", "second"], followUp: [] } },
      } as acp.SessionUpdate),
      [{ type: "steer_queue", remaining: 2 }],
    );

    assert.equal(
      hooks.sessionUpdate?.("s1", {
        sessionUpdate: "session_info_update",
        title: "Renamed",
      } as acp.SessionUpdate),
      undefined,
    );
  });

  it("tracks completed assistant message ids for inclusive fork and rewind", () => {
    const hooks = piExtension.open(initResponse, conn);
    assert.equal(hooks.rewindPoint?.("s1"), undefined);

    // Streaming chunk records the message id without intercepting text delivery.
    assert.equal(
      hooks.sessionUpdate?.("s1", {
        sessionUpdate: "agent_message_chunk",
        messageId: "entry-1:0",
        content: { type: "text", text: "Hello" },
      } as unknown as acp.SessionUpdate),
      undefined,
    );
    // Not forkable until the assistant_message marker reports a completed stopReason.
    assert.equal(hooks.rewindPoint?.("s1"), undefined);

    assert.deepEqual(
      hooks.sessionUpdate?.("s1", {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "" },
        _meta: { pi: { event: "assistant_message", stopReason: "end_turn" } },
      } as unknown as acp.SessionUpdate),
      [],
    );
    assert.deepEqual(hooks.rewindPoint?.("s1"), { acpSessionId: "s1", cursorId: "entry-1:0" });

    // Aborted turns clear the next rewind point so a partial aborted reply is not rewindable.
    hooks.sessionUpdate?.("s1", {
      sessionUpdate: "agent_message_chunk",
      messageId: "entry-2:0",
      content: { type: "text", text: "" },
      _meta: { pi: { event: "assistant_message", stopReason: "aborted" } },
    } as unknown as acp.SessionUpdate);
    assert.equal(hooks.rewindPoint?.("s1"), undefined);

    assert.deepEqual(hooks.forkParams?.({ acpSessionId: "s1", cursorId: "entry-1:0" }), {
      _meta: { jetbrains: { air: { fork: { version: 1, messageId: "entry-1:0" } } } },
    });
    assert.deepEqual(hooks.forkParams?.({ acpSessionId: "s1" }), {});
  });

  it("does not enable message-id fork unless jetbrains.air.fork v1 is advertised", () => {
    const without = piExtension.open(
      {
        protocolVersion: 1,
        agentCapabilities: { _meta: { pi: { version: "0.1.9" } } },
      } as unknown as acp.InitializeResponse,
      conn,
    );
    assert.equal(without.rewindPoint, undefined);
    assert.equal(without.forkParams, undefined);
  });
});
