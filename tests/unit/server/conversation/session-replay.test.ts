/** Unit tests for replaying a session log, including guest links and cross-session metadata. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { SessionLogRecord } from "../../../../src/server/conversation/session-log.ts";
import { replaySessionLog } from "../../../../src/server/conversation/session-replay.ts";

function toJsonl(records: SessionLogRecord[]): string {
  return records.map((r) => JSON.stringify(r)).join("\n");
}

const BASE_SESSION: SessionLogRecord = {
  type: "session",
  id: "8a1bbb12",
  cwd: "/tmp/project",
  command: "claude",
  args: [],
  ts: 1000,
};

describe("replaySessionLog group chat records", () => {
  let tmp = "";
  let prevState: string | undefined;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(os.tmpdir(), "botdepot-store-"));
    prevState = process.env.XDG_STATE_HOME;
    process.env.XDG_STATE_HOME = tmp;
  });

  afterEach(() => {
    if (prevState === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = prevState;
    rmSync(tmp, { recursive: true, force: true });
  });
  it("round-trips guest_invite, guest_uninvite, from, toGuests, command, and fromSession", () => {
    const raw = toJsonl([
      BASE_SESSION,
      { type: "guest_invite", guestSessionId: "c3f901a4", ts: 1100 },
      { type: "guest_invite", guestSessionId: "deadbeef", ts: 1200 },
      {
        type: "user_message",
        id: "u1",
        text: "@reviewer Check edge cases",
        toGuests: ["reviewer"],
        ts: 1300,
      },
      { type: "user_message", id: "u3", text: "/review guests.ts", command: true, ts: 1320 },
      {
        type: "user_message",
        id: "u2",
        text: "Forwarded prompt",
        fromSession: { sessionId: "11223344", title: "Host session" },
        ts: 1350,
      },
      {
        type: "agent_message",
        id: "a1",
        text: "Looks good",
        completedAt: 1450,
        from: {
          sessionId: "c3f901a4",
          name: "@reviewer",
          agentName: "Antigravity",
          to: "you",
        },
        ts: 1400,
      },
      { type: "guest_uninvite", guestSessionId: "deadbeef", ts: 1500 },
    ]);

    const replayed = replaySessionLog(raw);
    assert.ok(replayed);
    assert.deepEqual([...replayed.guests], ["c3f901a4"]);

    assert.equal(replayed.data.items.length, 4);
    const [u1, u3, u2, a1] = replayed.data.items;
    assert.equal(u3?.kind === "user_message" && u3.command, true);
    assert.equal(u1?.kind, "user_message");
    assert.deepEqual(u1.toGuests, ["reviewer"]);
    assert.equal(u2?.kind, "user_message");
    assert.deepEqual(u2.fromSession, { sessionId: "11223344", title: "Host session" });
    assert.equal(a1?.kind, "agent_message");
    assert.deepEqual(a1.from, {
      sessionId: "c3f901a4",
      name: "@reviewer",
      agentName: "Antigravity",
      to: "you",
    });
  });

  it("keeps linked guests across a rewind", () => {
    const raw = toJsonl([
      BASE_SESSION,
      { type: "guest_invite", guestSessionId: "c3f901a4", ts: 1100 },
      { type: "user_message", id: "u1", text: "First", ts: 1200 },
      {
        type: "agent_message",
        id: "a1",
        text: "Reply 1",
        from: { sessionId: "8a1bbb12", name: "Claude Code" },
        ts: 1300,
      },
      { type: "user_message", id: "u2", text: "Before rewind", ts: 1500 },
      { type: "user_message", id: "u3", text: "Rewind target", ts: 1600 },
      {
        type: "agent_message",
        id: "a2",
        text: "Guest reply after rewind point",
        from: { sessionId: "c3f901a4", name: "@reviewer", agentName: "Antigravity", to: "you" },
        ts: 1700,
      },
      { type: "rewind", itemId: "u3", ts: 1800 },
    ]);

    const replayed = replaySessionLog(raw);
    assert.ok(replayed);
    assert.deepEqual([...replayed.guests], ["c3f901a4"]);
    assert.deepEqual(
      replayed.data.items.map((item) => item.id),
      ["u1", "a1", "u2"],
    );
  });
});

describe("replaySessionLog prompt history", () => {
  it("keeps prompts across /clear and rewind, once each, without other sessions' prompts", () => {
    const raw = toJsonl([
      BASE_SESSION,
      { type: "prompt_history", prompts: ["Archived"], ts: 1050 },
      { type: "user_message", id: "u1", text: "First", ts: 1100 },
      { type: "user_message", id: "u2", text: "Steered", ts: 1300 },
      { type: "user_message", id: "u2", text: "Steered", steered: "delivered", ts: 1310 },
      {
        type: "user_message",
        id: "u3",
        text: "From the host",
        fromSession: { sessionId: "c3f901a4", title: "Host" },
        ts: 1400,
      },
      { type: "user_message", id: "u4", text: "Steered", ts: 1500 },
      { type: "user_message", id: "u6", text: "", ts: 1550 },
      { type: "user_message", id: "u5", text: "Rewound", ts: 1600 },
      { type: "rewind", itemId: "u5", ts: 1700 },
    ]);
    const replayed = replaySessionLog(raw);
    assert.ok(replayed);
    assert.deepEqual(replayed.data.promptHistory, ["Archived", "First", "Steered", "Rewound"]);
  });
});

describe("replaySessionLog activity time", () => {
  it("takes the last timeline change, not later metadata records", () => {
    const raw = toJsonl([
      BASE_SESSION,
      { type: "user_message", id: "u1", text: "Hi", ts: 1100 },
      { type: "agent_message", id: "a1", text: "Hello", ts: 1200, completedAt: 1300 },
      { type: "usage", usage: { context: { share: 0.1 } }, ts: 1400 },
      { type: "config", values: { mode: "plan" }, ts: 1500 },
      { type: "session_info", title: "Renamed", byUser: true, ts: 1600 },
    ]);
    assert.equal(replaySessionLog(raw)?.data.updatedAt, 1300);
  });

  it("takes the last session_info title and tracks byUser", () => {
    const auto = replaySessionLog(
      toJsonl([BASE_SESSION, { type: "session_info", title: "botdepot 2", ts: 1000 }]),
    );
    assert.equal(auto?.data.title, "botdepot 2");
    assert.equal(auto?.data.name, "botdepot-2");
    assert.equal(auto?.facts.titleByUser, false);

    const renamed = replaySessionLog(
      toJsonl([
        BASE_SESSION,
        { type: "session_info", title: "botdepot 2", ts: 1000 },
        { type: "session_info", title: "Custom", byUser: true, ts: 1100 },
      ]),
    );
    assert.equal(renamed?.data.title, "Custom");
    assert.equal(renamed?.facts.titleByUser, true);
  });
});
