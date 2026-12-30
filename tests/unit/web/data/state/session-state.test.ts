/** Unit tests for how server messages change the sessions the UI shows. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { HighlightedDiff } from "../../../../../src/protocol/rest-api.ts";
import type {
  CompiledBlock,
  SessionData,
  SessionInfo,
  TimelineItem,
} from "../../../../../src/protocol/ws-ui.ts";
import {
  appendText,
  applyServerMessage,
  INITIAL_SESSIONS_STATE,
  type SessionsState,
} from "../../../../../src/web/data/state/session-state.ts";

function info(id: string, updatedAt = 1): SessionInfo {
  return {
    id,
    title: id,
    name: id,
    cwd: "/work",
    displayCwd: "/work",
    command: "agent",
    args: [],
    status: "idle",
    createdAt: 1,
    updatedAt,
  };
}

function reply(id: string, text = ""): Extract<TimelineItem, { kind: "agent_message" }> {
  return { kind: "agent_message", id, text, timestamp: 1 };
}

function open(items: TimelineItem[], id = "s1"): SessionsState {
  const session = {
    ...info(id),
    items,
    unloadedTurns: [],
    artifacts: [],
    configOptions: [],
    configDefaults: {},
    availableCommands: [],
    queuedPrompts: [],
    permissionRequests: [],
    elicitationRequests: [],
    plans: [],
    promptHistory: [],
  } as SessionData;
  return { ...INITIAL_SESSIONS_STATE, sessions: [info(id)], session };
}

const ids = (state: SessionsState) => state.session?.items.map((i) => i.id);

describe("applyServerMessage", () => {
  it("inserts a new item before `beforeId`, appends without one, and replaces a known one", () => {
    let state = open([reply("a"), reply("c")]);
    state = applyServerMessage(
      state,
      { type: "timeline.add", sessionId: "s1", item: reply("b"), beforeId: "c" },
      "s1",
    );
    state = applyServerMessage(
      state,
      { type: "timeline.add", sessionId: "s1", item: reply("d") },
      "s1",
    );
    state = applyServerMessage(
      state,
      { type: "timeline.update", sessionId: "s1", item: reply("a", "new") },
      "s1",
    );
    assert.deepEqual(ids(state), ["a", "b", "c", "d"]);
    assert.equal(
      state.session?.items[0]?.kind === "agent_message" && state.session.items[0].text,
      "new",
    );
  });

  it("keeps the state itself for another session's timeline", () => {
    const state = open([reply("a")]);
    const next = applyServerMessage(
      state,
      { type: "timeline.add", sessionId: "s2", item: reply("b") },
      "s1",
    );
    assert.equal(next, state);
  });

  it("cuts a reply's blocks to `count` and sets the sent block", () => {
    const block = (index: number, html: string) => ({ index, html }) as unknown as CompiledBlock;
    let state = open([{ ...reply("a"), blocks: [block(0, "x"), block(1, "y"), block(2, "z")] }]);
    state = applyServerMessage(
      state,
      { type: "timeline.block", sessionId: "s1", itemId: "a", count: 2, block: block(1, "Y") },
      "s1",
    );
    const item = state.session?.items[0];
    assert.deepEqual(item?.kind === "agent_message" && item.blocks, [block(0, "x"), block(1, "Y")]);
  });

  it("puts highlighted diffs in the tool calls they belong to", () => {
    const call = (id: string): TimelineItem => ({
      kind: "tool_call",
      id,
      timestamp: 0,
      toolCall: {
        toolCallId: id,
        title: "Edit",
        status: "completed",
        content: [
          { type: "terminal", terminalId: "t" },
          { type: "diff", path: "a.ts" },
        ],
      },
    });
    const diff = { path: "a.ts", hunks: [] } as unknown as HighlightedDiff;
    const state = applyServerMessage(
      open([call("a"), call("b")]),
      { type: "timeline.diffs", sessionId: "s1", itemId: "b", diffs: [{ index: 1, diff }] },
      "s1",
    );
    const contents = state.session?.items.map((i) => i.kind === "tool_call" && i.toolCall.content);
    assert.deepEqual(contents, [
      [
        { type: "terminal", terminalId: "t" },
        { type: "diff", path: "a.ts" },
      ],
      [
        { type: "terminal", terminalId: "t" },
        { type: "diff", path: "a.ts", diff },
      ],
    ]);
  });

  it("drops the rewound item and everything after it", () => {
    const state = applyServerMessage(
      open([reply("a"), reply("b"), reply("c")]),
      { type: "session.rewound", sessionId: "s1", itemId: "b" },
      "s1",
    );
    assert.deepEqual(ids(state), ["a"]);
  });

  it("adds earlier turns above, ignores late ones and changes to turns that are not loaded", () => {
    const stop = (turnId: string) => ({ turnId, label: turnId });
    let state = open([reply("c")]);
    if (state.session) state.session.unloadedTurns = [stop("a"), stop("b")];
    const earlier = {
      type: "timeline.earlier" as const,
      sessionId: "s1",
      before: "c",
      items: [reply("b")],
      unloadedTurns: [stop("a")],
    };
    const update = { type: "timeline.update" as const, sessionId: "s1", item: reply("a") };
    assert.equal(applyServerMessage(state, update, "s1"), state);
    state = applyServerMessage(state, earlier, "s1");
    assert.deepEqual(ids(state), ["b", "c"]);
    assert.equal(applyServerMessage(state, earlier, "s1"), state);

    // A rewind to a turn that is not loaded leaves only the turns before it.
    state = applyServerMessage(
      state,
      { type: "session.rewound", sessionId: "s1", itemId: "a" },
      "s1",
    );
    assert.deepEqual([ids(state), state.session?.unloadedTurns], [[], []]);
  });

  it("closes a session the list no longer has, and marks a missing selection not found", () => {
    const state = applyServerMessage(
      open([reply("a")]),
      { type: "session.list", sessions: [info("s2")] },
      "s1",
    );
    assert.equal(state.session, null);
    assert.equal(state.notFoundId, "s1");
  });

  it("keeps the list newest first and updates the open session's info", () => {
    let state = open([reply("a")]);
    state = { ...state, sessions: [info("s2", 5), info("s1", 1)] };
    state = applyServerMessage(
      state,
      { type: "session.info", session: { ...info("s1", 9), title: "Renamed" } },
      "s1",
    );
    assert.deepEqual(
      state.sessions.map((s) => s.id),
      ["s1", "s2"],
    );
    assert.equal(state.session?.title, "Renamed");
  });

  it("takes `session.data` only for the selected session", () => {
    const data = open([reply("a")], "s2").session as SessionData;
    const ignored = applyServerMessage(
      INITIAL_SESSIONS_STATE,
      { type: "session.data", session: data },
      "s1",
    );
    assert.equal(ignored, INITIAL_SESSIONS_STATE);
    const taken = applyServerMessage(
      { ...INITIAL_SESSIONS_STATE, notFoundId: "s2" },
      { type: "session.data", session: data },
      "s2",
    );
    assert.equal(taken.session, data);
    assert.equal(taken.notFoundId, null);
  });
});

describe("appendText", () => {
  it("appends to replies and thoughts of the open session only", () => {
    const thought: TimelineItem = { kind: "agent_thought", id: "t", text: "hm", timestamp: 1 };
    const state = open([reply("a", "Hel"), thought]);
    const next = appendText(
      state,
      "s1",
      new Map([
        ["a", "lo"],
        ["t", "m"],
      ]),
    );
    assert.deepEqual(
      next.session?.items.map((i) => ("text" in i ? i.text : "")),
      ["Hello", "hmm"],
    );
    assert.equal(appendText(state, "s2", new Map([["a", "x"]])), state);
  });
});
