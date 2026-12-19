/** Unit tests for pure timeline-to-turn grouping and tool display titles. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TimelineItem, ToolCallState } from "../../../src/protocol/ws-ui.ts";
import {
  formatRelative,
  formatToolGroupSummary,
  groupStepEntries,
  groupTimelineIntoTurns,
  messagePreview,
  messageRecipient,
  messageTimeLabel,
  segmentSteps,
  stabilizeTurns,
  summarizeSteps,
  summarizeToolCalls,
  type ToolCallTimelineItem,
  type Turn,
  thoughtParts,
  toolCallsElapsedMs,
  toolDisplayTitle,
  toolSubject,
  turnDurationMs,
} from "../../../src/shared/turns.ts";

describe("groupTimelineIntoTurns", () => {
  it("keeps a simple text reply unfolded with empty steps", () => {
    const items: TimelineItem[] = [
      { kind: "user_message", id: "u1", text: "hi", timestamp: 1000 },
      { kind: "agent_message", id: "m1", text: "hello", timestamp: 2000 },
    ];
    const turns = groupTimelineIntoTurns(items, false, "s1");
    assert.equal(turns.length, 1);
    assert.equal(turns[0]?.steps.length, 0);
    assert.equal(turns[0]?.finalMessage?.id, "m1");
  });

  it("keeps a running host turn intact when a @guest prompt arrives mid-turn", () => {
    const items: TimelineItem[] = [
      { kind: "user_message", id: "u1", text: "Fix bug", timestamp: 1000 },
      { kind: "agent_thought", id: "th1", text: "Checking...", timestamp: 1100 },
      {
        kind: "user_message",
        id: "u2",
        text: "@reviewer Check edge cases",
        toGuests: ["reviewer"],
        timestamp: 1200,
      },
      {
        kind: "agent_message",
        id: "m1",
        text: "Fixed the bug.",
        timestamp: 1300,
        completedAt: 1400,
        from: { sessionId: "host", name: "Claude Code" },
      },
      {
        kind: "agent_message",
        id: "g1",
        text: "Looks good.",
        timestamp: 1500,
        completedAt: 1500,
        from: { sessionId: "rev", name: "@reviewer", agentName: "Antigravity", to: "you" },
      },
    ];
    const turns = groupTimelineIntoTurns(items, false, "host");
    assert.equal(turns.length, 2);
    assert.equal(turns[0]?.userMessage?.id, "u1");
    assert.equal(turns[0]?.finalMessage?.id, "m1");
    assert.equal(turns[1]?.userMessage?.id, "u2");
    assert.equal(turns[1]?.finalMessage?.id, "g1");
  });

  it("folds thoughts, intermediate messages, and retried tool calls into steps", () => {
    const items: TimelineItem[] = [
      { kind: "user_message", id: "u2", text: "draw", timestamp: 10_000 },
      { kind: "agent_thought", id: "th1", text: "checking guide", timestamp: 11_000 },
      { kind: "agent_message", id: "m1", text: "Fetching guide...", timestamp: 11_500 },
      {
        kind: "tool_call",
        id: "t1",
        toolCall: {
          toolCallId: "1",
          title: "Run get_guide",
          status: "completed",
          rawInput: { toolSummary: "Diagram guide lookup" },
        },
        timestamp: 12_000,
      },
      {
        kind: "tool_call",
        id: "t2",
        toolCall: { toolCallId: "2", title: "Run submit_artifact_source", status: "failed" },
        timestamp: 15_000,
      },
      {
        kind: "tool_call",
        id: "t3",
        toolCall: { toolCallId: "3", title: "Run submit_artifact_source", status: "completed" },
        timestamp: 18_000,
      },
      { kind: "agent_message", id: "m2", text: "Done!", timestamp: 20_000 },
    ];

    const turns = groupTimelineIntoTurns(items, false, "s1");
    assert.equal(turns.length, 1);
    assert.equal(turns[0]?.steps.length, 5);
    assert.equal(turns[0]?.finalMessage?.id, "m2");
    assert.equal(turns[0]?.stats.toolCount, 3);
    assert.equal(turns[0]?.stats.failedToolCount, 1);
    assert.equal(turns[0]?.stats.thoughtCount, 1);
  });

  it("promotes a settled reply followed only by a trailing thought", () => {
    const items: TimelineItem[] = [
      { kind: "user_message", id: "u1", text: "Draw it", timestamp: 1000 },
      { kind: "agent_message", id: "m1", text: '<Diagram id="flow" />', timestamp: 1100 },
      { kind: "agent_thought", id: "th1", text: "Calling task_complete.", timestamp: 1200 },
    ];
    const settled = groupTimelineIntoTurns(items, false, "s1");
    assert.equal(settled[0]?.finalMessage?.id, "m1");
    assert.deepEqual(
      settled[0]?.steps.map((s) => s.id),
      ["th1"],
    );

    // An earlier message before a tool call stays folded when only a thought follows the tool.
    const withTool: TimelineItem[] = [
      { kind: "user_message", id: "u2", text: "Run it", timestamp: 2000 },
      { kind: "agent_message", id: "m2", text: "Running...", timestamp: 2100 },
      {
        kind: "tool_call",
        id: "t1",
        toolCall: { toolCallId: "1", title: "bash", status: "completed" },
        timestamp: 2200,
      },
      { kind: "agent_thought", id: "th2", text: "Done.", timestamp: 2300 },
    ];
    const settledTool = groupTimelineIntoTurns(withTool, false, "s1");
    assert.equal(settledTool[0]?.finalMessage, undefined);
  });

  it("keeps a notice in turn order unless it closes a settled turn", () => {
    const tool = (id: string, ts: number): TimelineItem => ({
      kind: "tool_call",
      id: `tool:${id}`,
      toolCall: { toolCallId: id, title: "ls", kind: "execute", status: "completed" },
      timestamp: ts,
    });
    const notice = (id: string, ts: number): TimelineItem => ({
      kind: "notice",
      id,
      severity: "info",
      message: "Compacted.",
      timestamp: ts,
    });
    const items: TimelineItem[] = [
      { kind: "user_message", id: "u1", text: "go", timestamp: 1000 },
      tool("a", 1100),
      notice("n1", 1200),
      tool("b", 1300),
    ];

    // The running turn keeps the notice among its steps, above the live status.
    const running = groupTimelineIntoTurns(items, true, "s1")[0];
    assert.deepEqual(
      running?.steps.map((s) => s.id),
      ["tool:a", "n1", "tool:b"],
    );
    assert.deepEqual(running?.notices, []);
    assert.deepEqual(
      segmentSteps(running?.steps ?? [], []).map((s) => s.id),
      ["tools-tool:a", "n1", "tools-tool:b"],
    );

    // Settled, a notice before the reply stays a step and one after it follows the reply.
    const settled = groupTimelineIntoTurns(
      [
        ...items,
        { kind: "agent_message", id: "m1", text: "Done.", timestamp: 1400, completedAt: 1500 },
        notice("n2", 1600),
      ],
      false,
      "s1",
    )[0];
    assert.equal(settled?.finalMessage?.id, "m1");
    assert.deepEqual(
      settled?.steps.map((s) => s.id),
      ["tool:a", "n1", "tool:b"],
    );
    assert.deepEqual(
      settled?.notices.map((n) => n.id),
      ["n2"],
    );
  });

  it("keeps the reply of an ended turn and puts later work the agent did on its own in a background turn", () => {
    const tool = (id: string, ts: number): TimelineItem => ({
      kind: "tool_call",
      id: `tool:${id}`,
      toolCall: { toolCallId: id, title: "cat out.txt", kind: "execute", status: "completed" },
      timestamp: ts,
    });
    const items: TimelineItem[] = [
      { kind: "user_message", id: "u1", text: "run it in the background", timestamp: 1000 },
      tool("bash", 1100),
      { kind: "agent_message", id: "m1", text: "Started.", timestamp: 1200, completedAt: 1300 },
      { kind: "turn_end", id: "e1", stopReason: "end_turn", timestamp: 1300 },
      // A notice, such as a compaction, stays with the ended turn.
      { kind: "notice", id: "n1", severity: "info", message: "Compacted.", timestamp: 1400 },
      tool("read", 5000),
      { kind: "agent_message", id: "m2", text: "It finished.", timestamp: 5100 },
    ];

    // Busy before the first background item arrives: the ended turn stays settled.
    const starting = groupTimelineIntoTurns(items.slice(0, 5), true, "s1");
    assert.equal(starting[0]?.isActive, false);
    assert.equal(starting[0]?.finalMessage?.id, "m1");

    const running = groupTimelineIntoTurns(items, true, "s1");
    assert.equal(running.length, 2);
    assert.equal(running[0]?.finalMessage?.id, "m1");
    assert.deepEqual(
      running[0]?.notices.map((n) => n.id),
      ["n1"],
    );
    assert.equal(running[0]?.isActive, false);
    assert.equal(running[1]?.background, true);
    assert.equal(running[1]?.isActive, true);
    assert.equal(running[1]?.finalMessage, undefined);

    const settled = groupTimelineIntoTurns(
      [...items, { kind: "turn_end", id: "e2", stopReason: "end_turn", timestamp: 5200 }],
      false,
      "s1",
    );
    assert.equal(settled[1]?.finalMessage?.id, "m2");
    assert.deepEqual(
      settled[1]?.steps.map((s) => s.id),
      ["tool:read"],
    );

    // A steered prompt opens a turn inside the running one; the one `turn_end` closes both, so
    // later work after a guest note does not land in the first.
    const steered = groupTimelineIntoTurns(
      [
        { kind: "user_message", id: "u1", text: "go", timestamp: 1000 },
        tool("a", 1100),
        {
          kind: "user_message",
          id: "u2",
          text: "also this",
          steered: "delivered",
          timestamp: 1200,
        },
        { kind: "agent_message", id: "m1", text: "Done.", timestamp: 1300, completedAt: 1300 },
        { kind: "turn_end", id: "e1", stopReason: "end_turn", timestamp: 1300 },
        {
          kind: "user_message",
          id: "g",
          text: "@rev look",
          toGuests: ["rev"],
          timestamp: 1400,
        },
        tool("b", 2000),
      ],
      false,
      "s1",
    );
    assert.deepEqual(
      steered.map((t) => [t.userMessage?.id ?? "background", t.steps.map((s) => s.id)]),
      [
        ["u1", ["tool:a"]],
        ["u2", []],
        ["g", []],
        ["background", ["tool:b"]],
      ],
    );
    // The steered turn's live clock keeps counting from the prompt that started the work.
    assert.equal(steered[1]?.stats.startTs, 1200);
    assert.equal(steered[1]?.stats.workStartTs, 1000);
    assert.equal(turnDurationMs(steered[1] as Turn), 100);

    // The next prompt opens its own turn.
    const next = groupTimelineIntoTurns(
      [...items, { kind: "user_message", id: "u2", text: "thanks", timestamp: 6000 }],
      false,
      "s1",
    );
    assert.deepEqual(
      next.map((t) => t.userMessage?.id ?? "background"),
      ["u1", "background", "u2"],
    );
  });

  it("keeps a trailing message in steps while a multi-step turn is still active", () => {
    const items: TimelineItem[] = [
      { kind: "user_message", id: "u1", text: "Fix it", timestamp: 1000 },
      { kind: "agent_thought", id: "t1", text: "Checking...", timestamp: 1100 },
      { kind: "agent_message", id: "m1", text: "Reading the file.", timestamp: 1200 },
    ];
    const active = groupTimelineIntoTurns(items, true, "s1");
    assert.equal(active[0]?.finalMessage, undefined);
    assert.deepEqual(
      active[0]?.steps.map((s) => s.id),
      ["t1", "m1"],
    );
    assert.equal(active[0]?.stats.activeLabel, "Writing response…");

    const settled = groupTimelineIntoTurns(items, false, "s1");
    assert.equal(settled[0]?.finalMessage?.id, "m1");
    assert.deepEqual(
      settled[0]?.steps.map((s) => s.id),
      ["t1"],
    );
  });

  it("measures a settled turn from the prompt to the end of the reply", () => {
    const items: TimelineItem[] = [
      { kind: "user_message", id: "u1", text: "go", timestamp: 1000 },
      {
        kind: "tool_call",
        id: "t1",
        toolCall: {
          toolCallId: "1",
          title: "Run ls",
          status: "completed",
          startedAt: 2000,
          completedAt: 5000,
        },
        timestamp: 2000,
      },
      { kind: "agent_message", id: "m1", text: "done", timestamp: 6000, completedAt: 9000 },
    ];
    assert.equal(turnDurationMs(groupTimelineIntoTurns(items, false, "s1")[0] as Turn), 8000);
    assert.equal(turnDurationMs(groupTimelineIntoTurns(items, true, "s1")[0] as Turn), undefined);

    const { completedAt: _, ...streaming } = items[2] as Extract<
      TimelineItem,
      { kind: "agent_message" }
    >;
    const older = groupTimelineIntoTurns(
      [items[0], items[1], streaming] as TimelineItem[],
      false,
      "s1",
    );
    assert.equal(turnDurationMs(older[0] as Turn), 5000);
  });

  it("prefers rawInput.toolSummary when present", () => {
    assert.equal(
      toolDisplayTitle({
        toolCallId: "1",
        title: "Run mcp_botdepot_get_guide",
        status: "completed",
        rawInput: { toolSummary: "Diagram guide lookup" },
      }),
      "Diagram guide lookup",
    );
  });

  it("names what a call works on unless the title already holds it", () => {
    const text = (tc: ToolCallState) => toolSubject(tc)?.text;
    const target = { path: "/p/src/a.ts", displayPath: "src/a.ts", line: 4, more: 0 };
    const read = { toolCallId: "1", title: "Read File", status: "completed", target };
    assert.deepEqual(toolSubject(read), {
      text: "src/a.ts:4",
      tooltip: "/p/src/a.ts",
      isPath: true,
    });
    assert.equal(text({ ...read, target: { ...target, line: undefined, more: 2 } }), "src/a.ts +2");
    assert.equal(text({ ...read, title: "Read src/a.ts" }), undefined);
    assert.equal(text({ ...read, target: undefined }), undefined);

    const run = { toolCallId: "2", title: "Run Command", kind: "execute", status: "completed" };
    assert.equal(text({ ...run, command: "git status\ngit log" }), "git status");
    assert.equal(text({ ...run, command: 'cd "~/a b" && grep -n x pom.xml' }), "grep -n x pom.xml");
    assert.equal(text({ ...run, command: "cd ~/work" }), "cd ~/work");
    assert.equal(text({ ...run, title: "ls -la", command: "ls -la" }), undefined);
    assert.equal(text({ ...run, kind: "other", command: "ls" }), undefined);

    const grep = { toolCallId: "3", title: "Grep Search", kind: "search", status: "completed" };
    assert.equal(
      text({ ...grep, search: { query: "foo|bar", scope: "**/*.ts" } }),
      "foo|bar in **/*.ts",
    );
    assert.equal(text({ ...grep, search: { query: "foo" } }), "foo");
  });

  it("carries activeSubject on stats for a running tool call", () => {
    const target = { path: "/p/src/app.ts", displayPath: "src/app.ts", more: 0 };
    const turns = groupTimelineIntoTurns(
      [
        { kind: "user_message", id: "u1", text: "Check app", timestamp: 1000 },
        {
          kind: "tool_call",
          id: "t1",
          toolCall: { toolCallId: "t1", title: "Read file", status: "in_progress", target },
          timestamp: 1100,
        },
      ],
      true,
      "s1",
    );
    assert.equal(turns[0]?.stats.activeLabel, "Read file");
    assert.deepEqual(turns[0]?.stats.activeSubject, {
      text: "src/app.ts",
      tooltip: "/p/src/app.ts",
      isPath: true,
    });
  });
});

describe("segmentSteps", () => {
  const tool = (
    id: string,
    kind: string,
    extra: Partial<ToolCallState> = {},
  ): ToolCallTimelineItem => ({
    kind: "tool_call",
    id,
    toolCall: { toolCallId: id, title: `Tool ${id}`, kind, status: "completed", ...extra },
    timestamp: 0,
  });

  it("starts a segment at each thought, narration, or sent message and attaches the tool calls after it", () => {
    const sent: TimelineItem & { kind: "agent_message" } = {
      kind: "agent_message",
      id: "s1",
      text: "Ready for review.",
      timestamp: 0,
      from: { sessionId: "coder", name: "@coder", to: "@reviewer" },
    };
    const steps: TimelineItem[] = [
      tool("t0", "read"),
      { kind: "agent_thought", id: "th1", text: "plan", timestamp: 0 },
      tool("t1", "read"),
      tool("t2", "edit"),
      { kind: "agent_message", id: "m1", text: "   ", timestamp: 0 },
      { kind: "agent_message", id: "m2", text: "Now the tests.", timestamp: 0 },
      { kind: "agent_thought", id: "th2", text: "check", timestamp: 0 },
      tool("t3", "execute"),
      sent,
      tool("t4", "execute"),
    ];
    const segments = segmentSteps(steps, [sent]);
    assert.deepEqual(
      segments.map((s) => [s.lead?.id ?? s.sent?.id, s.tools.map((t) => t.id)]),
      [
        [undefined, ["t0"]],
        ["th1", ["t1", "t2"]],
        ["m2", []],
        ["th2", ["t3"]],
        // A sent message keeps its place and takes no tool calls.
        ["s1", []],
        [undefined, ["t4"]],
      ],
    );
  });

  it("summarizes tool calls by kind in order of first use, counting distinct files", () => {
    const at = (path: string) => ({ locations: [{ path }] });
    const tools = [
      tool("1", "edit", at("a.ts")),
      tool("2", "execute"),
      tool("3", "edit", at("a.ts")),
      tool("4", "edit", at("b.ts")),
      tool("5", "search"),
      tool("6", "execute"),
      tool("7", "think"),
      tool("8", "read"),
    ];
    assert.equal(
      summarizeToolCalls(tools),
      "Edited 2 files, ran 2 commands, searched once, used 1 tool, read 1 file",
    );
  });

  it("summarizes a turn's steps as its thoughts, then its tool calls", () => {
    const thought = (id: string, text: string): TimelineItem => ({
      kind: "agent_thought",
      id,
      text,
      timestamp: 0,
    });
    assert.equal(
      summarizeSteps([
        thought("a", "plan"),
        tool("1", "read"),
        thought("b", "check"),
        thought("c", " "),
      ]),
      "2 thoughts, read 1 file",
    );
    assert.equal(summarizeSteps([thought("a", "plan")]), "1 thought");
    assert.equal(summarizeSteps([tool("1", "execute")]), "Ran 1 command");
    assert.equal(summarizeSteps([]), "Worked");
  });

  it("measures tool calls from the first start to the last end", () => {
    assert.equal(
      toolCallsElapsedMs([
        tool("1", "read", { startedAt: 2000, completedAt: 3000 }),
        tool("2", "read", { startedAt: 1000, completedAt: 4500 }),
      ]),
      3500,
    );
    assert.equal(toolCallsElapsedMs([tool("1", "read")]), undefined);
  });
});

describe("groupStepEntries", () => {
  it("groups 2+ consecutive read/search tool calls and leaves single or other kinds ungrouped", () => {
    const steps: TimelineItem[] = [
      {
        kind: "tool_call",
        id: "t1",
        toolCall: { toolCallId: "1", title: "Read a.ts", kind: "read", status: "completed" },
        timestamp: 1000,
      },
      {
        kind: "tool_call",
        id: "t2",
        toolCall: { toolCallId: "2", title: "Read b.ts", kind: "read", status: "completed" },
        timestamp: 1100,
      },
      {
        kind: "tool_call",
        id: "t3",
        toolCall: { toolCallId: "3", title: "Edit b.ts", kind: "edit", status: "completed" },
        timestamp: 1200,
      },
      {
        kind: "tool_call",
        id: "t4",
        toolCall: { toolCallId: "4", title: "Search foo", kind: "search", status: "completed" },
        timestamp: 1300,
      },
      { kind: "agent_thought", id: "th1", text: "thinking", timestamp: 1400 },
      {
        kind: "tool_call",
        id: "t5",
        toolCall: { toolCallId: "5", title: "Read c.ts", kind: "read", status: "completed" },
        timestamp: 1500,
      },
      {
        kind: "tool_call",
        id: "t6",
        toolCall: { toolCallId: "6", title: "Search bar", kind: "search", status: "completed" },
        timestamp: 1600,
      },
    ];

    const grouped = groupStepEntries(steps);
    assert.equal(grouped.length, 5);
    assert.equal(grouped[0]?.kind, "tool_group");
    if (grouped[0]?.kind === "tool_group") {
      assert.equal(grouped[0].items.length, 2);
      assert.equal(formatToolGroupSummary(grouped[0].items), "Read 2 files");
    }
    assert.equal(grouped[1]?.kind, "item");
    assert.equal(grouped[2]?.kind, "item");
    assert.equal(grouped[3]?.kind, "item");
    assert.equal(grouped[4]?.kind, "tool_group");
    if (grouped[4]?.kind === "tool_group") {
      assert.equal(grouped[4].items.length, 2);
      assert.equal(formatToolGroupSummary(grouped[4].items), "2 read & search calls");
    }
  });
});

describe("stabilizeTurns", () => {
  it("preserves object references for unchanged settled turns while a new turn streams", () => {
    const settledItems: TimelineItem[] = [
      { kind: "user_message", id: "u1", text: "first", timestamp: 1000 },
      { kind: "agent_message", id: "m1", text: "reply 1", timestamp: 2000 },
    ];
    const firstPass = groupTimelineIntoTurns(settledItems, false, "s1");

    const streamingItems: TimelineItem[] = [
      ...settledItems,
      { kind: "user_message", id: "u2", text: "second", timestamp: 3000 },
      { kind: "agent_message", id: "m2", text: "partial...", timestamp: 4000 },
    ];
    const secondPass = stabilizeTurns(
      firstPass,
      groupTimelineIntoTurns(streamingItems, true, "s1"),
    );

    assert.equal(secondPass.length, 2);
    assert.equal(secondPass[0], firstPass[0]);
    assert.equal(secondPass[1]?.isActive, true);
  });
});

describe("formatRelative", () => {
  const now = 10_000_000;
  it("rounds down to the largest whole unit", () => {
    assert.equal(formatRelative(now - 30_000, now), "just now");
    assert.equal(formatRelative(now - 4 * 60_000, now), "4m ago");
    assert.equal(formatRelative(now - 3 * 3_600_000, now), "3h ago");
    assert.equal(formatRelative(now - 2 * 86_400_000, now), "2d ago");
  });

  it("treats a future time as now", () => {
    assert.equal(formatRelative(now + 5_000, now), "just now");
  });
});

describe("messageTimeLabel", () => {
  const now = new Date(2026, 10, 29, 15, 0).getTime();
  it("shows only how long ago for a time today", () => {
    assert.equal(messageTimeLabel(now - 5 * 60_000, now), "5m ago");
  });

  it("adds the date and time for an earlier day, and the year for an earlier year", () => {
    const yesterday = new Date(2026, 10, 28, 9, 5).getTime();
    assert.match(messageTimeLabel(yesterday, now), /^1d ago · .*28.*0?9.05/);
    assert.doesNotMatch(messageTimeLabel(yesterday, now), /2026/);
    const lastYear = new Date(2025, 0, 2, 9, 5).getTime();
    assert.match(messageTimeLabel(lastYear, now), /2025/);
  });
});

describe("groupTimelineIntoTurns in group chats", () => {
  const tool = (id: string, ts: number): TimelineItem => ({
    kind: "tool_call",
    id,
    timestamp: ts,
    toolCall: { toolCallId: id, title: "Read file", status: "completed" } as ToolCallState,
  });

  it("opens a turn for each message that wakes the agent and keeps sent messages visible", () => {
    // A guest's own view: a forwarded user prompt, then a host agent's message.
    const items: TimelineItem[] = [
      {
        kind: "user_message",
        id: "u1",
        text: "hi",
        timestamp: 1,
        fromSession: { sessionId: "host", title: "Coder" },
      },
      tool("t1", 2),
      // A delivered send_message call repeats the sent step and drops; a failed one stays.
      {
        kind: "tool_call",
        id: "m1",
        timestamp: 2,
        toolCall: { toolCallId: "m1", title: "mcp__botdepot__send_message", status: "completed" },
      },
      {
        kind: "tool_call",
        id: "m2",
        timestamp: 2,
        toolCall: {
          toolCallId: "m2",
          title: "Run command",
          command: "botdepot tool send_message --to user",
          status: "failed",
        },
      },
      // A command that only mentions send_message is not one.
      {
        kind: "tool_call",
        id: "m3",
        timestamp: 2,
        toolCall: {
          toolCallId: "m3",
          title: "rg send_message src",
          kind: "execute",
          command: "rg send_message src",
          status: "completed",
        },
      },
      {
        kind: "agent_message",
        id: "s1",
        text: "Hello!",
        timestamp: 3,
        completedAt: 3,
        from: { sessionId: "guest", name: "Antigravity", to: "you in Coder" },
      },
      {
        kind: "agent_message",
        id: "a1",
        text: "I replied.",
        timestamp: 4,
        completedAt: 4,
        from: { sessionId: "guest", name: "Antigravity" },
      },
      {
        kind: "agent_message",
        id: "w1",
        text: "What time is it?",
        timestamp: 5,
        completedAt: 5,
        from: { sessionId: "host", name: "Claude Code", to: "Antigravity" },
      },
      tool("t2", 6),
      {
        kind: "agent_message",
        id: "a2",
        text: "Sent the time.",
        timestamp: 7,
        completedAt: 7,
        from: { sessionId: "guest", name: "Antigravity" },
      },
    ];
    const turns = groupTimelineIntoTurns(items, false, "guest");
    assert.deepEqual(
      turns.map((t) => ({
        prompt: t.userMessage?.id,
        incoming: t.incoming?.id,
        sent: t.sent.map((m) => m.id),
        steps: t.steps.map((s) => s.id),
        final: t.finalMessage?.id,
      })),
      [
        {
          prompt: "u1",
          incoming: undefined,
          sent: ["s1"],
          steps: ["t1", "m2", "m3", "s1"],
          final: "a1",
        },
        { prompt: undefined, incoming: "w1", sent: [], steps: ["t2"], final: "a2" },
      ],
    );
  });
});

describe("messagePreview", () => {
  it("takes the first line of text without Markdown or component tags", () => {
    assert.equal(
      messagePreview("## **Verdict:** see [a.ts](src/a.ts#L1)\nmore"),
      "Verdict: see a.ts",
    );
    assert.equal(messagePreview('\n<Diagram id="x" />\n- `one` item'), "one item");
    assert.equal(messagePreview("```ts\ncode"), "code");
    assert.equal(messagePreview(""), "");
  });
});

describe("messageRecipient", () => {
  const from = { sessionId: "c3f901a4", name: "@reviewer" };
  it("names another agent or the chat a note went to, and nothing for the user here", () => {
    assert.equal(messageRecipient(undefined), undefined);
    assert.equal(messageRecipient(from), undefined);
    assert.equal(messageRecipient({ ...from, to: "you" }), undefined);
    // An agent label is never a name to address.
    assert.equal(messageRecipient({ ...from, to: "Claude Agent" }), undefined);
    assert.deepEqual(messageRecipient({ ...from, to: "@coder" }), {
      kind: "agent",
      name: "@coder",
    });
    assert.deepEqual(messageRecipient({ ...from, to: "you in @coder" }), {
      kind: "chat",
      name: "@coder",
    });
  });
});

describe("thoughtParts", () => {
  it("splits a leading bold heading line from the rest", () => {
    assert.deepEqual(thoughtParts("**Planning**\n\nRead the file."), {
      heading: "Planning",
      body: "Read the file.",
    });
    assert.deepEqual(thoughtParts("Plain **bold** text"), { body: "Plain **bold** text" });
  });
});
