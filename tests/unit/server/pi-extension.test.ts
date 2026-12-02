/** Unit tests for the Pi (`@openma/pi-acp`) extension (`docs/acp-capabilities-pi.md`). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type * as acp from "@agentclientprotocol/sdk/unstable";
import { piExtension } from "../../../src/server/pi-extension.ts";

const initResponse = {
  protocolVersion: 1,
  agentCapabilities: { _meta: { pi: { version: "0.1.9" } } },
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
});
