/**
 * Unit tests for the Kiro extension. The fixtures are shaped like what `kiro-cli acp` 3.7.1 sent in
 * a live session (`docs/acp-capabilities-kiro.md`).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type * as acp from "@agentclientprotocol/sdk/unstable";
import type { ExtensionConnection } from "../../../../src/server/agent/agent-extension.ts";
import {
  KiroNotices,
  kiroContextOutput,
  kiroExtension,
  kiroQuestion,
  kiroQuotaPools,
  SteerNoteFilter,
  type SteerNoteOutput,
} from "../../../../src/server/agent/kiro-extension.ts";

const initResponse = {
  protocolVersion: 1,
  agentCapabilities: {
    loadSession: true,
    sessionCapabilities: { list: {}, close: {}, fork: { _meta: { kiro: { messageId: true } } } },
    _meta: { kiro: { extensionMethods: ["_kiro/session/compact", "_kiro/session/history"] } },
  },
} as unknown as acp.InitializeResponse;

function open(
  init = initResponse,
  conn: ExtensionConnection = { request: async () => ({}) as never },
) {
  return kiroExtension.open(init, conn);
}

function info(kiro: Record<string, unknown>): acp.SessionUpdate {
  return { sessionUpdate: "session_info_update", _meta: { kiro } } as acp.SessionUpdate;
}

describe("KiroNotices", () => {
  // `_kiro/mcp/status` as kiro-cli 3.11.0 sent it for a server whose command does not exist.
  const status = (state: string) => ({
    servers: [
      { name: "github", status: "disabled" },
      {
        name: "broken",
        status: state,
        failedAuthorization: false,
        ...(state === "failed" ? { errorMessage: "spawn /nonexistent/mcp-server ENOENT" } : {}),
      },
    ],
  });

  it("reports a failed MCP server once until it recovers", () => {
    const notices = new KiroNotices();
    const failed = {
      type: "notice",
      severity: "warning",
      message: 'MCP server "broken" failed to start: spawn /nonexistent/mcp-server ENOENT',
    };
    assert.deepEqual(notices.events("_kiro/mcp/status", status("connecting")), []);
    assert.deepEqual(notices.events("_kiro/mcp/status", status("failed")), [failed]);
    assert.deepEqual(notices.events("_kiro/mcp/status", status("failed")), []);
    assert.deepEqual(notices.events("_kiro/mcp/status", status("connected")), []);
    assert.deepEqual(notices.events("_kiro/mcp/status", status("failed")), [failed]);
  });

  it("shows rate limits, system messages by level, and ignores other notifications", () => {
    const notices = new KiroNotices();
    assert.deepEqual(
      notices.events("_kiro/error/rate_limit", { sessionId: "s1", message: "High load" }),
      [{ type: "notice", severity: "warning", message: "High load" }],
    );
    assert.deepEqual(
      notices.events("_kiro/system/notify", { level: "error", message: "Login expired" }),
      [{ type: "notice", severity: "error", message: "Login expired" }],
    );
    assert.deepEqual(notices.events("_kiro/system/notify", { level: "info" }), []);
    assert.deepEqual(notices.events("_kiro/tools/didChange", { sessionId: "s1" }), []);
  });
});

describe("kiroQuestion", () => {
  it("asks a choice among the options, or free text without them, and answers as Kiro expects", () => {
    const choice = kiroQuestion({
      toolCallId: "t1",
      question: "**Which color do you prefer?**",
      options: [{ title: "red" }, { title: "blue" }],
    });
    assert.deepEqual(choice?.prompt, {
      mode: "form",
      message: "Which color do you prefer?",
      schema: {
        properties: { answer: { type: "string", title: "Answer", enum: ["red", "blue"] } },
        required: ["answer"],
      },
      toolCallId: "t1",
    });
    assert.deepEqual(choice?.result({ action: "accept", content: { answer: "red" } }), {
      action: "answered",
      answer: "red",
    });
    assert.deepEqual(choice?.result({ action: "cancel" }), { action: "dismissed" });

    const free = kiroQuestion({ question: "Name the **branch** to use", options: [] });
    assert.deepEqual(free?.prompt.mode === "form" && free.prompt.schema.properties.answer, {
      type: "string",
      title: "Answer",
    });
    assert.equal(free?.prompt.message, "Name the **branch** to use");
    assert.deepEqual(free?.result({ action: "accept", content: { answer: " " } }), {
      action: "dismissed",
    });
    assert.equal(kiroQuestion({ options: [{ title: "x" }] }), undefined);
  });
});

describe("kiroContextOutput", () => {
  // Trimmed from the `_kiro/session/context` `show` answer recorded on 2026-12-17 (kiro-cli 3.11.0).
  const answer = {
    success: true,
    entries: [],
    breakdown: {
      contextFiles: {
        tokens: 67,
        percent: 0,
        items: [
          { name: "~/.kiro/steering/global|tools.md", tokens: 67, progressivelyLoaded: false },
          { name: "~/.kiro/skills/kind/SKILL.md", tokens: 0, progressivelyLoaded: true },
          { name: "~/.kiro/skills/memory/SKILL.md", tokens: 0, progressivelyLoaded: true },
        ],
      },
      tools: {
        tokens: 4426,
        percent: 0.4,
        mcp: { tokens: 0, percent: 0 },
        builtin: { tokens: 4426, percent: 0.4 },
      },
      yourPrompts: { tokens: 4430, percent: 0.4 },
    },
  };

  it("sums the categories, splits tools, and lists the loaded files with Markdown escaped", () => {
    assert.deepEqual(kiroContextOutput(answer), {
      message: "8,923 tokens in use",
      details: [
        "| Category | Tokens | Share |",
        "|:--|--:|--:|",
        "| Context files | 67 | 0% |",
        "| Tools: built-in | 4,426 | 0.4% |",
        "| Tools: MCP | 0 | 0% |",
        "| Your prompts | 4,430 | 0.4% |",
        "",
        "**Context files**",
        "",
        "- \\~/.kiro/steering/global\\|tools.md: 67 tokens",
        "- 2 more load when the agent needs them",
      ].join("\n"),
    });
  });

  it("offers /recap and /context only when Kiro advertises their methods", async () => {
    assert.deepEqual(
      open().commands?.map((c) => c.name),
      ["compact"],
    );
    const calls: unknown[] = [];
    const hooks = open(
      {
        ...initResponse,
        agentCapabilities: {
          ...initResponse.agentCapabilities,
          _meta: { kiro: { extensionMethods: ["_kiro/session/recap", "_kiro/session/context"] } },
        },
      } as unknown as acp.InitializeResponse,
      {
        request: async (method, params) => {
          calls.push([method, params]);
          return (method === "_kiro/session/recap" ? { text: "Fixed the parser." } : {}) as never;
        },
      },
    );
    assert.deepEqual(
      hooks.commands?.map((c) => c.name),
      ["recap", "context"],
    );
    assert.deepEqual(await hooks.commands?.[0].run("s1", ""), {
      message: "Where the conversation stands",
      details: "Fixed the parser.",
    });
    await hooks.commands?.[1].run("s1", "");
    assert.deepEqual(calls, [
      ["_kiro/session/recap", { sessionId: "s1" }],
      ["_kiro/session/context", { sessionId: "s1", subcommand: "show" }],
    ]);
  });
});

describe("kiroQuotaPools", () => {
  // The `_kiro/account/getUsage` answer shape recorded on 2026-12-16 (kiro-cli 3.10.3).
  const answer = {
    success: true,
    data: {
      planName: "KIRO PRO",
      billingCycleReset: "2027-01-01",
      usageBreakdowns: [
        { resourceType: "CREDIT", displayName: "Credits", used: 250, limit: 1000, hasLimit: true },
      ],
      bonusCredits: [],
    },
  };

  it("maps the plan's credits to a meter with a percent, amounts, and reset date", () => {
    assert.deepEqual(kiroQuotaPools(answer), [
      {
        id: "plan",
        label: "KIRO PRO",
        meters: [
          {
            id: "credit",
            label: "Credits",
            usedPercent: 25,
            used: 250,
            limit: 1000,
            unit: "credits",
            resetsAt: "2027-01-01",
          },
        ],
      },
    ]);
  });

  it("marks a used-up allowance and leaves out the limit of one without a limit", () => {
    const [full, unlimited] =
      kiroQuotaPools({
        data: {
          usageBreakdowns: [
            { resourceType: "CREDIT", displayName: "Credits", used: 1000, limit: 1000 },
            { resourceType: "BONUS", displayName: "Bonus", used: 5, limit: 0, hasLimit: false },
          ],
        },
      })[0]?.meters ?? [];
    assert.equal(full?.status, "exceeded");
    assert.equal(unlimited?.limit, undefined);
    assert.equal(unlimited?.usedPercent, undefined);
  });

  it("reports no pools for an answer without breakdowns", () => {
    assert.deepEqual(kiroQuotaPools({ success: true, data: {} }), []);
    assert.deepEqual(kiroQuotaPools(undefined), []);
  });
});

describe("kiroExtension", () => {
  it("announces a rewind point at the last message before each prompt after the first", () => {
    const hooks = open();
    const update = (kiro: Record<string, unknown>) => hooks.sessionUpdate?.("s1", info(kiro));

    assert.deepEqual(update({ kind: "user_message_id_assigned", userMessageId: "u1" }), []);
    assert.deepEqual(
      update({ kind: "turn_end", messageId: "t1-turn-end", stopReason: "end_turn" }),
      [],
    );
    assert.deepEqual(update({ kind: "user_message_id_assigned", userMessageId: "u2" }), [
      { type: "rewind_point", point: { acpSessionId: "s1", cursorId: "t1-turn-end" } },
    ]);
    // A cancelled turn may end without `turn_end`; the fork then keeps that prompt's whole turn.
    assert.deepEqual(update({ kind: "user_message_id_assigned", userMessageId: "u3" }), [
      { type: "rewind_point", point: { acpSessionId: "s1", cursorId: "u2" } },
    ]);
    assert.deepEqual(hooks.forkParams?.({ acpSessionId: "s1", cursorId: "t1-turn-end" }), {
      _meta: { kiro: { messageId: "t1-turn-end" } },
    });
    assert.deepEqual(hooks.forkParams?.({ acpSessionId: "s1" }), {});
  });

  it("does not rewind or fork by message id unless the agent advertises it", () => {
    const init = {
      ...initResponse,
      agentCapabilities: { ...initResponse.agentCapabilities, sessionCapabilities: { fork: {} } },
    } as acp.InitializeResponse;
    const hooks = open(init);
    hooks.sessionUpdate?.("s1", info({ kind: "user_message_id_assigned", userMessageId: "u1" }));
    assert.deepEqual(
      hooks.sessionUpdate?.("s1", info({ kind: "user_message_id_assigned", userMessageId: "u2" })),
      [],
    );
    assert.equal(hooks.forkParams, undefined);
  });

  it("reports context usage as a share and session usage as credits", () => {
    const hooks = open();
    assert.deepEqual(
      hooks.sessionUpdate?.(
        "s1",
        info({
          kind: "context_usage",
          usagePercentage: 2.3,
          contextUsage: { usagePercentage: 2.3 },
        }),
      ),
      [{ type: "usage", usage: { context: { share: 0.023 } } }],
    );
    assert.deepEqual(
      hooks.sessionUpdate?.(
        "s1",
        info({
          kind: "session_usage",
          credits: [{ usage: 0.036, unit: "credit", unitPlural: "credits" }],
        }),
      ),
      [{ type: "usage", usage: { cost: { amount: 0.036, unit: "credits" } } }],
    );
  });

  it("reports a finished summary, manual or automatic, as a compaction", () => {
    const hooks = open();
    const update = (kiro: Record<string, unknown>) => hooks.sessionUpdate?.("s1", info(kiro));
    update({ kind: "user_message_id_assigned", userMessageId: "u1" });
    update({ kind: "turn_end", messageId: "t1-turn-end" });
    assert.deepEqual(update({ kind: "summarization_completed", summarization: {} }), [
      { type: "compacted" },
    ]);
    // The next prompt has no message before it that the agent still knows.
    assert.deepEqual(update({ kind: "user_message_id_assigned", userMessageId: "u2" }), []);
    assert.equal(hooks.sessionUpdate?.("s1", info({ kind: "summarization_started" })), undefined);
  });

  it("leaves other updates, such as titles, to standard ACP", () => {
    const hooks = open();
    const titled = {
      sessionUpdate: "session_info_update",
      title: "Run a command",
      _meta: { kiro: { kind: "focus_update", title: "Run a command" } },
    } as acp.SessionUpdate;
    assert.equal(hooks.sessionUpdate?.("s1", titled), undefined);
  });

  it("moves the note on a queued steer out of the reply", () => {
    const hooks = open();
    const chunk = (text: string) =>
      hooks.sessionUpdate?.("s1", {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text },
      } as acp.SessionUpdate);
    hooks.sessionUpdate?.("s1", info({ kind: "steering_queued", messageId: "steer-m1" }));
    assert.deepEqual(chunk("Done.\n\n[STEERING steer-m1: Handled it.]"), [
      { type: "agent_message_delta", text: "Done.\n\n" },
    ]);
    assert.deepEqual(hooks.endAgentMessage?.("s1"), [
      { type: "steer_note", id: "m1", text: "Handled it." },
    ]);
  });

  it("drops a sub-agent's replies and thoughts and keeps this agent's own", () => {
    const hooks = open();
    const chunk = (sessionUpdate: string, text: string, kiro: Record<string, unknown>) =>
      hooks.sessionUpdate?.("s1", {
        sessionUpdate,
        content: { type: "text", text },
        _meta: { kiro },
      } as acp.SessionUpdate);
    const sub = { agentSubtaskId: "a1", executionId: "e1" };
    assert.deepEqual(chunk("agent_thought_chunk", "Checking the repo", sub), []);
    assert.deepEqual(chunk("agent_message_chunk", "The command printed `x`.", sub), []);
    assert.equal(chunk("agent_thought_chunk", "Keep it short", { executionId: "e1" }), undefined);
    assert.deepEqual(chunk("agent_message_chunk", "The sub-agent ran it.", { executionId: "e1" }), [
      { type: "agent_message_delta", text: "The sub-agent ran it." },
    ]);
  });

  it("marks tool calls Approve for me let through", () => {
    const hooks = open();
    assert.deepEqual(hooks.toolCall?.({ _meta: { kiro: { trustClassifierApproved: true } } }), {
      autoApproved: true,
    });
    assert.deepEqual(hooks.toolCall?.({ _meta: { kiro: { toolOrigin: "default" } } }), {});
  });

  it("reads what the built-in search tools look for", () => {
    const hooks = open();
    const call = (kind: acp.ToolKind | undefined, rawInput: unknown) =>
      hooks.toolCall?.({ kind, rawInput });
    assert.deepEqual(
      call("search", { query: "a|b", includePattern: "**/*.ts", excludePattern: "x" }),
      {
        search: { query: "a|b", scope: "**/*.ts" },
      },
    );
    assert.deepEqual(call(undefined, { query: "pom.xml", explanation: "e" }), {
      search: { query: "pom.xml" },
    });
    assert.deepEqual(call("search", { path: "/w/src", depth: 2 }), {
      locations: [{ path: "/w/src" }],
    });
    assert.deepEqual(call("read", { path: "/w/a.ts", offset: null, limit: null }), {});
    assert.deepEqual(call("other", { query: "weather" }), {});
  });

  it("offers the consent scopes and the command of a permission request, and sends the chosen scope", () => {
    const hooks = open();
    const params = {
      sessionId: "s1",
      toolCall: { toolCallId: "c1", status: "pending", title: "touch a.txt" },
      options: [],
      _meta: {
        kiro: {
          command: "touch a.txt",
          consent: {
            capability: "shell",
            scopes: ["session", "launching-session", "workspace", "user"],
          },
        },
      },
    } as unknown as acp.RequestPermissionRequest;
    assert.deepEqual(hooks.permissionPrompt?.(params), {
      scopes: ["session", "workspace", "user"],
      command: "touch a.txt",
    });
    assert.deepEqual(
      hooks.permissionResponseMeta?.({
        outcome: "selected",
        optionId: "always-accept",
        scope: "workspace",
      }),
      { kiro: { consent: { scope: "workspace" } } },
    );
    assert.equal(
      hooks.permissionResponseMeta?.({ outcome: "selected", optionId: "accept" }),
      undefined,
    );
  });

  it("names the MCP tool of a permission request from `mcpTool.identity`", () => {
    // Shaped like what Kiro CLI 3.10.2 sent (docs/acp-capabilities-kiro.md §9).
    const params = {
      sessionId: "s1",
      toolCall: { toolCallId: "c1", status: "pending", title: "@mcpuppet/search" },
      options: [],
      _meta: {
        kiro: {
          toolId: "mcp_mcpuppet_search",
          mcpTool: { version: 1, identity: { serverName: "mcpuppet", toolName: "search" } },
        },
      },
    } as unknown as acp.RequestPermissionRequest;
    assert.deepEqual(open().permissionPrompt?.(params), {
      mcpTool: { server: "mcpuppet", name: "search" },
    });
  });

  it("offers /compact, passes its instructions, and reports a busy agent", async () => {
    const sent: Array<[string, unknown]> = [];
    let success = true;
    const hooks = open(initResponse, {
      request: async (method, params) => {
        sent.push([method, params]);
        return { success } as never;
      },
    });
    const compact = hooks.commands?.find((c) => c.name === "compact");
    assert.ok(compact);
    await compact.run("s1", "");
    await compact.run("s1", "keep the API decisions");
    assert.deepEqual(sent, [
      ["_kiro/session/compact", { sessionId: "s1" }],
      ["_kiro/session/compact", { sessionId: "s1", value: "keep the API decisions" }],
    ]);
    await assert.rejects(() => compact.run("s1", "x".repeat(4001)), /over 4000/);
    success = false;
    await assert.rejects(() => compact.run("s1", ""), /busy/);

    const without = open({
      ...initResponse,
      agentCapabilities: { ...initResponse.agentCapabilities, _meta: { kiro: {} } },
    } as acp.InitializeResponse);
    assert.deepEqual(without.commands, []);
  });

  it("reopens without replay and refuses unknown sessions", () => {
    assert.deepEqual(open().reopenMeta, { kiro: { noReplay: true, requireExisting: true } });
    assert.equal(open().steer, "steer-ext");
    assert.equal(open().reportsSteerDelivery, true);
  });

  it("reports mid-turn steer delivery and cancel drops", () => {
    const hooks = open();
    const update = (kiro: Record<string, unknown>) => hooks.sessionUpdate?.("s1", info(kiro));
    assert.deepEqual(update({ kind: "steering_queued", messageId: "steer-m1", content: "hi" }), []);
    assert.deepEqual(update({ kind: "steering_injected", messageId: "steer-m1", content: "hi" }), [
      { type: "steer_status", ids: ["m1"], status: "delivered" },
    ]);
    assert.deepEqual(update({ kind: "steering_cleared", messageIds: ["steer-m2", "steer-m3"] }), [
      { type: "steer_status", ids: ["m2", "m3"], status: "dropped" },
    ]);
  });

  it("sends the instructions as an always-included steering document and loads forks", () => {
    const steering = {
      kiro: { steering: [{ name: "botdepot", inclusion: "always", content: "hello" }] },
    };
    assert.deepEqual(open().instructionsMeta?.("hello", "new"), steering);
    assert.deepEqual(open().instructionsMeta?.("hello", "load"), steering);
    assert.equal(open().loadAfterFork, true);
  });

  it("files Kiro's non-standard `thinking` category under `model_config`", () => {
    const options = [
      { id: "thinking", name: "Thinking", category: "thinking", currentValue: "on", options: [] },
      { id: "autopilot", name: "Autopilot", currentValue: "on", options: [] },
    ];
    assert.deepEqual(
      open()
        .configOptions?.(options)
        .map((o) => [o.id, o.category]),
      [
        ["thinking", "model_config"],
        ["autopilot", undefined],
      ],
    );
  });
});

/** Stream `chunks` through a filter that knows `steer-a`, then end the block. */
function stream(chunks: string[]): SteerNoteOutput {
  const filter = new SteerNoteFilter((id) => id === "steer-a");
  const outs = [...chunks.map((c) => filter.push(c)), filter.end()];
  return { text: outs.map((o) => o.text).join(""), notes: outs.flatMap((o) => o.notes) };
}

describe("SteerNoteFilter", () => {
  it("takes out a note split across chunks, including links and line breaks", () => {
    const out = stream([
      "Done.\n\n[STEER",
      "ING steer-a: Fixed [the link](a.mdx)\nand reran ",
      "the check.]",
    ]);
    assert.equal(out.text, "Done.\n\n");
    assert.deepEqual(out.notes, [
      { id: "steer-a", text: "Fixed [the link](a.mdx)\nand reran the check." },
    ]);
  });

  it("keeps text after a note mid-reply", () => {
    const out = stream(["[STEERING steer-a: ok]\n\nMore text."]);
    assert.equal(out.text, "More text.");
    assert.equal(out.notes.length, 1);
  });

  it("leaves unknown ids, mid-line mentions, code fences, and unclosed notes as text", () => {
    const texts = [
      "[STEERING steer-b: other session]",
      "Kiro asks for [STEERING steer-a: note] lines.",
      "```\n[STEERING steer-a: example]\n```\n",
      "[STEERING steer-a: no closing bracket",
      "[Link](x) at a line start",
    ];
    for (const text of texts) {
      assert.deepEqual(stream([text]), { text, notes: [] }, text);
    }
  });
});
