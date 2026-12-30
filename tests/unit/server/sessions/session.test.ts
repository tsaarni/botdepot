/** Unit tests for Session titles, session log replay, `/clear`, continuing, and disposing a deleted session. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type {
  ConfigOption,
  ServerToUiMessage,
  TimelineItem,
} from "../../../../src/protocol/ws-ui.ts";
import type {
  AgentAdapter,
  RestoreOutcome,
  SteerOutcome,
} from "../../../../src/server/agent/agent.ts";
import { appConfigSchema } from "../../../../src/server/base/config.ts";
import {
  deleteSessionData,
  sessionDir,
  sessionLogPath,
} from "../../../../src/server/base/session-files.ts";
import { listConversations } from "../../../../src/server/conversation/conversation-archive.ts";
import { appendSessionLog } from "../../../../src/server/conversation/session-log.ts";
import { replaySessionLog } from "../../../../src/server/conversation/session-replay.ts";
import { AgentPreferences } from "../../../../src/server/sessions/agent-preferences.ts";
import { loadArchivedSessions } from "../../../../src/server/sessions/archived-sessions.ts";
import { Session } from "../../../../src/server/sessions/session.ts";
import { countingAdapter } from "../counting-adapter.ts";
import { withTempEnvDir } from "../temp-env.ts";

describe("Session title", () => {
  it("uses explicit title when provided and falls back to cwd basename otherwise", () => {
    const custom = new Session({
      id: "s1",
      cwd: "/Users/me/project",
      title: "  Prod debug  ",
      command: "agy",
      args: ["acp"],
      emit: () => {},
    });
    assert.equal(custom.info().title, "Prod debug");

    const fallback = new Session({
      id: "s2",
      cwd: "/Users/me/project",
      command: "agy",
      args: ["acp"],
      emit: () => {},
    });
    assert.equal(fallback.info().title, "project");
  });

  it("replays session_info title from session.jsonl", () => {
    const raw = [
      JSON.stringify({
        type: "session",
        id: "s1",
        cwd: "/Users/me/project",
        command: "agy",
        args: ["acp"],
        ts: 1000,
      }),
      JSON.stringify({ type: "session_info", title: "Prod debug", byUser: true, ts: 1000 }),
    ].join("\n");
    const replayed = replaySessionLog(`${raw}\n`);
    assert.equal(replayed?.data.title, "Prod debug");
    assert.equal(replayed?.facts.titleByUser, true);
  });

  it(
    "deletes persisted session directories via deleteSessionData",
    withStateDir(async () => {
      appendSessionLog("deadbeef", {
        type: "session",
        id: "deadbeef",
        cwd: "/tmp",
        command: "agy",
        args: ["acp"],
        ts: 1000,
      });
      assert.equal(existsSync(sessionDir("deadbeef")), true);
      deleteSessionData("deadbeef");
      assert.equal(existsSync(sessionDir("deadbeef")), false);
    }),
  );
});

describe("Session dispose", () => {
  it(
    "stops emitting and persisting once the session is deleted",
    withStateDir(async () => {
      const emitted: string[] = [];
      const session = new Session({
        id: "d1",
        cwd: "/tmp",
        command: "agy",
        args: [],
        emit: (msg) => emitted.push(msg.type),
      });
      await session.startAdapter(countingAdapter().adapter);
      deleteSessionData("d1");
      const before = emitted.length;

      session.dispose();
      await session.sendPrompt("late update");

      assert.equal(emitted.length, before);
      assert.equal(existsSync(sessionDir("d1")), false);
    }),
  );
});

/** A test that runs with `BOTDEPOT_STATE_DIR` pointing at a temporary directory. */
function withStateDir(run: () => Promise<void>) {
  return () => withTempEnvDir("BOTDEPOT_STATE_DIR", run);
}

/** Reach `Session`'s private event and turn handlers the way an adapter's callbacks do. */
function agentSide(session: Session) {
  return session as unknown as {
    handleAgentEvent(e: unknown): void;
    handleTurnState(s: "idle"): Promise<void>;
  };
}

describe("Session rewind", () => {
  it(
    "forks at the prompt's point, drops it and later items, and replays without them",
    withStateDir(async () => {
      const emitted: ServerToUiMessage[] = [];
      const session = new Session({
        id: "r1",
        cwd: "/tmp",
        command: "agy",
        args: [],
        emit: (msg) => emitted.push(msg),
      });
      const { adapter, calls } = countingAdapter();
      await session.startAdapter(adapter);
      const agent = agentSide(session);
      for (const [n, text] of ["first", "second", "third"].entries()) {
        await session.sendPrompt(text);
        agent.handleAgentEvent({
          type: "rewind_point",
          point: { acpSessionId: "agent-1", cursorId: `before:${n + 1}` },
        });
        agent.handleAgentEvent({ type: "agent_message_delta", text: `reply ${n + 1}` });
        await agent.handleTurnState("idle");
      }
      const prompts = () => session.data().items.filter((i) => i.kind === "user_message");
      assert.ok(prompts().every((p) => p.kind === "user_message" && p.rewindable));

      await session.rewind(prompts()[1].id);
      assert.deepEqual(calls.forks, [{ acpSessionId: "agent-1", cursorId: "before:2" }]);
      assert.ok(emitted.some((m) => m.type === "session.rewound"));
      const kinds = session.data().items.map((i) => i.kind);
      assert.deepEqual(kinds, ["user_message", "agent_message"]);
      assert.equal(session.info().status, "idle");

      const replayed = replaySessionLog(readFileSync(sessionLogPath("r1"), "utf8"));
      assert.deepEqual(
        replayed?.data.items.map((i) => (i.kind === "user_message" ? i.text : i.kind)),
        ["first", "agent_message"],
      );
      assert.deepEqual([...(replayed?.conversation.rewindPoints.keys() ?? [])], [prompts()[0].id]);

      // The fork's first prompt gets no cursor; it takes the point the rewind forked at.
      await session.sendPrompt("second again");
      await agent.handleTurnState("idle");
      assert.equal(prompts()[1].kind === "user_message" && prompts()[1].rewindable, true);

      // Edit rewinds to the same point and sends the new text in its place.
      await session.editPrompt(prompts()[1].id, "second edited");
      assert.deepEqual(calls.forks.at(-1), { acpSessionId: "agent-1", cursorId: "before:2" });
      assert.deepEqual(
        prompts().map((p) => p.kind === "user_message" && p.text),
        ["first", "second edited"],
      );

      // A prompt that arrives while the edit forks waits for the edited prompt.
      await agent.handleTurnState("idle");
      const editing = session.editPrompt(prompts()[1].id, "second edited again");
      await session.receiveAgentPrompt({ name: "peer", sessionId: "p1" }, "hello");
      await editing;
      assert.match(calls.prompts.at(-1) ?? "", /second edited again/);
      await agent.handleTurnState("idle");
      assert.match(calls.prompts.at(-1) ?? "", /hello/);

      // An edit that starts no turn still settles the session.
      await agent.handleTurnState("idle");
      await session.editPrompt(prompts()[1].id, " ");
      await new Promise(setImmediate);
      assert.equal(session.info().status, "idle");
    }),
  );

  it(
    "ignores a cursor after the reply, and does nothing while a turn runs",
    withStateDir(async () => {
      const session = new Session({
        id: "r2",
        cwd: "/tmp",
        command: "agy",
        args: [],
        emit: () => {},
      });
      const { adapter, calls } = countingAdapter();
      await session.startAdapter(adapter);
      const agent = agentSide(session);
      const point = { acpSessionId: "agent-1", cursorId: "before:x" };
      await session.sendPrompt("first");
      await agent.handleTurnState("idle");
      // A cursor after the agent answered is not a prompt boundary.
      await session.sendPrompt("second");
      agent.handleAgentEvent({ type: "agent_message_delta", text: "reply" });
      agent.handleAgentEvent({ type: "rewind_point", point });
      await agent.handleTurnState("idle");
      const second = session.data().items[1];
      assert.equal(second.kind === "user_message" && second.rewindable, undefined);
      await session.rewind(second.id);
      assert.deepEqual(calls.forks, []);

      // A prompt with a cursor waits for the running turn to end.
      await session.sendPrompt("third");
      agent.handleAgentEvent({ type: "rewind_point", point });
      const third = session.data().items.at(-1);
      assert.equal(third?.kind === "user_message" && third.rewindable, true);
      await session.rewind(third?.id ?? "");
      assert.deepEqual(calls.forks, []);
      await agent.handleTurnState("idle");
      await session.rewind(third?.id ?? "");
      assert.deepEqual(calls.forks, [point]);
    }),
  );
});

describe("Session copy", () => {
  it(
    "copies up to the newest reply, names the copy, and forks at the source's next prompt",
    withStateDir(async () => {
      const session = new Session({
        id: "s1",
        cwd: "/tmp/proj",
        command: "agy",
        args: [],
        emit: () => {},
      });
      const { adapter } = countingAdapter();
      await session.startAdapter(adapter);
      const agent = agentSide(session);
      for (const n of [1, 2, 3]) {
        await session.sendPrompt(`prompt ${n}`);
        if (n > 1) {
          agent.handleAgentEvent({
            type: "rewind_point",
            point: { acpSessionId: "agent-1", cursorId: `before:${n}` },
          });
        }
        agent.handleAgentEvent({ type: "agent_message_delta", text: `reply ${n}` });
        await agent.handleTurnState("idle");
      }
      const items = session.data().items;

      for (const record of session.copyLog("c-whole", "Task").records) {
        appendSessionLog("c-whole", record);
      }
      const whole = replaySessionLog(readFileSync(sessionLogPath("c-whole"), "utf8"));
      assert.deepEqual(
        whole?.data.items.map((i) => ("text" in i ? i.text : i.kind)),
        items.map((i) => ("text" in i ? i.text : i.kind)),
      );
      const replayedReply = whole?.data.items.find((i) => i.kind === "agent_message");
      assert.equal(
        replayedReply?.kind === "agent_message" && typeof replayedReply.completedAt,
        "number",
        "a finished reply keeps when it stopped streaming across the log",
      );
      assert.equal(whole?.data.title, "Task");
      assert.equal(whole?.facts.titleByUser, true);
      assert.deepEqual(whole?.facts.copiedFrom, { sessionId: "s1", title: "proj" });
      assert.deepEqual(whole?.facts.forkSource?.point, { acpSessionId: "agent-1" });
      assert.equal(whole?.data.features?.canFork, true);

      // The source moves on after the whole copy: on attach, the copy forks before that prompt.
      const copy = Session.fromArchived(whole as NonNullable<typeof whole>, () => {});
      await session.sendPrompt("prompt 4");
      agent.handleAgentEvent({
        type: "rewind_point",
        point: { acpSessionId: "agent-1", cursorId: "before:4" },
      });
      copy.refineForkSource(session);
      assert.equal(copy.info().awaitingAgent, true);
      assert.deepEqual(
        (copy as unknown as { facts: { forkSource: { point: unknown } } }).facts.forkSource.point,
        {
          acpSessionId: "agent-1",
          cursorId: "before:4",
        },
      );
    }),
  );
});

describe("Session rename", () => {
  it(
    "keeps a name the user gave over the agent's titles, also after a replay",
    withStateDir(async () => {
      const session = new Session({
        id: "n1",
        cwd: "/tmp/proj",
        command: "agy",
        args: [],
        emit: () => {},
      });
      const { adapter } = countingAdapter();
      await session.startAdapter(adapter);
      const agent = agentSide(session);
      agent.handleAgentEvent({ type: "session_info", title: "Agent title" });
      assert.equal(session.info().title, "Agent title");

      session.rename("  My task  ");
      agent.handleAgentEvent({ type: "session_info", title: "Later agent title" });
      assert.equal(session.info().title, "My task");

      const replayed = replaySessionLog(readFileSync(sessionLogPath("n1"), "utf8"));
      assert.equal(replayed?.data.title, "My task");
      assert.equal(replayed?.facts.titleByUser, true);
      const restored = Session.fromArchived(replayed as NonNullable<typeof replayed>, () => {});
      (restored as unknown as { handleAgentEvent(e: unknown): void }).handleAgentEvent({
        type: "session_info",
        title: "Agent title after continue",
      });
      assert.equal(restored.info().title, "My task");
    }),
  );
});

describe("Session persistence", () => {
  it(
    "goes on with one warning when its log cannot be written",
    withStateDir(async () => {
      // A file where the session directory belongs makes every write fail.
      mkdirSync(path.dirname(sessionDir("p1")), { recursive: true });
      writeFileSync(sessionDir("p1"), "");
      const session = new Session({
        id: "p1",
        cwd: "/tmp",
        command: "agy",
        args: [],
        emit: () => {},
      });
      await session.startAdapter(countingAdapter().adapter);
      await session.sendPrompt("first");
      await agentSide(session).handleTurnState("idle");
      await session.sendPrompt("second");
      await Promise.resolve();
      const warnings = session
        .data()
        .items.filter((i) => i.kind === "notice" && i.severity === "warning");
      assert.equal(warnings.length, 1);
      assert.match(
        warnings[0].kind === "notice" ? warnings[0].message : "",
        /^Could not save this session/,
      );
      assert.equal(session.data().items.filter((i) => i.kind === "user_message").length, 2);
    }),
  );
});

describe("Session /clear", () => {
  it(
    "leaves an ended session ended when asked to rewind or to clear",
    withStateDir(async () => {
      const session = new Session({
        id: "r3",
        cwd: "/tmp",
        command: "agy",
        args: [],
        emit: () => {},
      });
      const { adapter, calls } = countingAdapter();
      await session.startAdapter(adapter);
      const agent = agentSide(session);
      await session.sendPrompt("first");
      agent.handleAgentEvent({
        type: "rewind_point",
        point: { acpSessionId: "agent-1", cursorId: "before:1" },
      });
      await agent.handleTurnState("idle");
      session.terminate();
      const prompt = session.data().items[0];

      assert.equal(await session.rewind(prompt.id), false);
      await session.sendPrompt("/clear");
      assert.deepEqual(calls.forks, []);
      assert.equal(session.info().status, "ended");
      assert.ok(session.data().items.some((i) => i.id === prompt.id));
    }),
  );

  it(
    "starts a new ACP session, archives the conversation, and replays without earlier items",
    withStateDir(async () => {
      const emitted: ServerToUiMessage[] = [];
      const session = new Session({
        id: "c1",
        cwd: "/tmp",
        command: "agy",
        args: [],
        emit: (msg) => emitted.push(msg),
      });
      const { adapter, calls } = countingAdapter();
      await session.startAdapter(adapter);
      assert.deepEqual(
        session.listCommands().map((c) => [c.name, c.kind]),
        [["clear", "botdepot"]],
      );

      await session.sendPrompt("first question");
      assert.deepEqual(calls.prompts, ["first question"]);
      // The mock adapter never reports turn end, so end the turn the way an adapter would.
      await (session as unknown as { handleTurnState(s: "idle"): Promise<void> }).handleTurnState(
        "idle",
      );
      // The agent's title goes in the summary, even when the user named the session.
      session.rename("My name");
      agentSide(session).handleAgentEvent({ type: "session_info", title: "Fix login" });
      assert.equal(
        replaySessionLog(readFileSync(sessionLogPath("c1"), "utf8"))?.conversation.title,
        "Fix login",
      );

      await session.sendPrompt("/clear");
      assert.equal(calls.newSessions, 1);
      assert.deepEqual(calls.prompts, ["first question"]);
      assert.ok(emitted.some((m) => m.type === "timeline.replaced"));

      const items = session.data().items;
      assert.equal(items.length, 1);
      assert.equal(items[0].kind, "notice");
      assert.equal(session.info().status, "idle");

      const replayed = replaySessionLog(readFileSync(sessionLogPath("c1"), "utf8"));
      assert.deepEqual(
        replayed?.data.items.map((i) => i.kind),
        ["notice"],
      );
      assert.deepEqual(replayed?.data.promptHistory, ["first question"]);
      assert.equal(replayed?.conversation.acpSessionId, "agent-2");
      assert.equal(replayed?.conversation.title, undefined);

      // The archive holds the old conversation, and its summary the ACP session it ran in.
      const [summary] = listConversations("c1");
      assert.equal(summary?.title, "Fix login");
      assert.equal(summary?.firstPrompt, "first question");
      assert.equal(summary?.acpSessionId, "agent-1");
      assert.equal(session.data().earlierConversations?.count, 1);
      const archive = readFileSync(
        path.join(sessionDir("c1"), "conversations", `${summary?.id}.jsonl`),
        "utf8",
      );
      assert.deepEqual(
        replaySessionLog(archive)?.data.items.map((i) => i.kind),
        ["user_message"],
      );
      assert.equal(readFileSync(sessionLogPath("c1"), "utf8").match(/"acp_session"/g)?.length, 1);

      // A conversation with only notices is dropped, not archived.
      await session.sendPrompt("/clear");
      assert.equal(session.data().earlierConversations?.count, 1);
      assert.equal(
        replaySessionLog(readFileSync(sessionLogPath("c1"), "utf8"))?.data.items.length,
        1,
      );
    }),
  );

  it(
    "resumes an earlier conversation and archives the current one in its place",
    withStateDir(async () => {
      const session = new Session({
        id: "r1",
        cwd: "/tmp",
        command: "agy",
        args: [],
        emit: () => {},
      });
      const { adapter, calls } = countingAdapter(undefined, { canRestore: true });
      await session.startAdapter(adapter);
      const idle = () =>
        (session as unknown as { handleTurnState(s: "idle"): Promise<void> }).handleTurnState(
          "idle",
        );
      await session.sendPrompt("first question");
      await idle();
      agentSide(session).handleAgentEvent({ type: "session_info", title: "First topic" });
      await session.sendPrompt("/clear");
      await session.sendPrompt("second question");
      await idle();

      const [first] = session.listEarlierConversations();
      assert.equal(first?.title, "First topic");
      assert.equal(first?.resumable, true);
      assert.equal(await session.resumeConversation(first.id), true);
      assert.deepEqual(calls.reopens, ["agent-1"]);

      // The resumed conversation is current, and the one it replaced is the only earlier one.
      const texts = (items: TimelineItem[]) =>
        items.flatMap((i) => (i.kind === "user_message" ? [i.text] : []));
      assert.deepEqual(texts(session.data().items), ["first question"]);
      const earlier = session.listEarlierConversations();
      assert.deepEqual(
        earlier.map((c) => c.firstPrompt),
        ["second question"],
      );
      assert.equal(session.data().earlierConversations?.count, 1);

      const replayed = replaySessionLog(readFileSync(sessionLogPath("r1"), "utf8"));
      assert.deepEqual(texts(replayed?.data.items ?? []), ["first question"]);
      assert.equal(replayed?.conversation.acpSessionId, "agent-1");
      assert.equal(replayed?.conversation.title, "First topic");
      assert.deepEqual(replayed?.data.promptHistory, ["first question", "second question"]);

      // Deleting the other one leaves none.
      session.deleteEarlierConversations([earlier[0].id]);
      assert.equal(session.data().earlierConversations, undefined);
      assert.deepEqual(session.listEarlierConversations(), []);
    }),
  );

  it(
    "keeps the picked model when the agent announces its defaults during session/new",
    withStateDir(async () => {
      const model = (current: string): ConfigOption => ({
        id: "model",
        name: "Model",
        category: "model",
        currentValue: current,
        options: [
          { value: "auto", name: "Auto" },
          { value: "pro", name: "Pro" },
        ],
      });
      const session = new Session({
        id: "c3",
        cwd: "/tmp",
        command: "kiro",
        args: [],
        emit: () => {},
      });
      const set: string[] = [];
      const announce = (value: string) =>
        agentSide(session).handleAgentEvent({
          type: "config_options",
          configOptions: [model(value)],
        });
      await session.startAdapter({
        ...countingAdapter().adapter,
        initialConfigOptions: [model("pro")],
        newSession: async () => {
          // Kiro sends `config_option_update` with the new session's defaults before answering.
          announce("auto");
          return [model("auto")];
        },
        setConfigOption: async (_configId, value) => {
          set.push(value);
          announce(value);
        },
      });

      await session.sendPrompt("/clear");
      assert.deepEqual(set, ["pro"]);
      assert.equal(session.data().configOptions[0]?.currentValue, "pro");
      const archived = replaySessionLog(readFileSync(sessionLogPath("c3"), "utf8"));
      assert.deepEqual(archived?.facts.configValues, { model: "pro" });
    }),
  );

  it(
    "sends /clear to the agent when the agent advertises its own clear command",
    withStateDir(async () => {
      const session = new Session({
        id: "c2",
        cwd: "/tmp",
        command: "agy",
        args: [],
        emit: () => {},
      });
      const { adapter, calls } = countingAdapter();
      await session.startAdapter(adapter);
      (session as unknown as { handleAgentEvent(e: unknown): void }).handleAgentEvent({
        type: "available_commands",
        commands: [{ name: "clear", description: "Agent clear", kind: "agent" }],
      });
      assert.deepEqual(
        session.listCommands().map((c) => c.name),
        ["clear"],
      );
      assert.equal(session.listCommands()[0].kind, "agent");

      await session.sendPrompt("/clear");
      assert.equal(calls.newSessions, 0);
      assert.deepEqual(calls.prompts, ["/clear"]);
    }),
  );
});

describe("Session skills", () => {
  it(
    "offers skills after the other commands, hides one whose name is taken, and sends the expanded text",
    withStateDir(async () => {
      const skill = (name: string, body: string) => ({ name, description: name, body });
      const session = new Session({
        id: "k1",
        cwd: "/tmp",
        command: "x",
        args: [],
        emit: () => {},
        skills: [
          skill("context", "Hidden by the agent's command"),
          skill("explain-change", "Explain."),
          skill("recap", "Hidden by BotDepot's command"),
        ],
      });
      const { adapter, calls } = countingAdapter(undefined, { commands: ["recap"] });
      await session.startAdapter(adapter);
      (session as unknown as { handleAgentEvent(e: unknown): void }).handleAgentEvent({
        type: "available_commands",
        commands: [{ name: "context", description: "The agent's own", kind: "agent" }],
      });
      assert.deepEqual(
        session.listCommands().map((c) => [c.name, c.kind]),
        [
          ["context", "agent"],
          ["clear", "botdepot"],
          ["recap", "botdepot"],
          ["explain-change", "skill"],
        ],
      );

      await session.sendPrompt("/explain-change  pr 7703 ");
      assert.deepEqual(calls.prompts, ["Explain.\n\nARGUMENTS: pr 7703"]);
      const message = session.data().items.findLast((i) => i.kind === "user_message");
      assert.equal(message?.kind === "user_message" && message.text, "/explain-change  pr 7703");
      assert.deepEqual(session.data().promptHistory, ["/explain-change  pr 7703"]);
    }),
  );
});

describe("Session extension commands", () => {
  it(
    "offers the extension's commands after BotDepot's, hides one the agent has, and runs it as a notice",
    withStateDir(async () => {
      const session = new Session({
        id: "x1",
        cwd: "/tmp",
        command: "x",
        args: [],
        emit: () => {},
      });
      const { adapter, calls } = countingAdapter(undefined, { commands: ["recap", "context"] });
      await session.startAdapter(adapter);
      assert.deepEqual(
        session.listCommands().map((c) => c.name),
        ["clear", "recap", "context"],
      );
      (session as unknown as { handleAgentEvent(e: unknown): void }).handleAgentEvent({
        type: "available_commands",
        commands: [{ name: "context", description: "The agent's own", kind: "agent" }],
      });
      assert.deepEqual(
        session.listCommands().map((c) => [c.name, c.kind]),
        [
          ["context", "agent"],
          ["clear", "botdepot"],
          ["recap", "botdepot"],
        ],
      );

      await session.sendPrompt("/recap  short ");
      assert.deepEqual(calls.commands, ["recap short"]);
      assert.deepEqual(calls.prompts, []);
      const notice = session.data().items.at(-1);
      assert.equal(notice?.kind === "notice" && notice.message, "ran recap");
      assert.equal(notice?.kind === "notice" && notice.command, "/recap  short");
      assert.equal(session.info().status, "idle");
      await session.sendPrompt("/clear");
      // ↑ recalls the command, also after a replay, but never `/clear`.
      assert.deepEqual(session.data().promptHistory, ["/recap  short"]);
      const replayed = replaySessionLog(readFileSync(sessionLogPath("x1"), "utf8"));
      assert.deepEqual(replayed?.data.promptHistory, ["/recap  short"]);
      // The agent's own `/context` goes to it as a prompt.
      await session.sendPrompt("/context");
      assert.deepEqual(calls.prompts, ["/context"]);
    }),
  );
});

describe("Session prompt commands", () => {
  it(
    "marks a prompt that starts with one of the session's commands, also on replay",
    withStateDir(async () => {
      const session = new Session({
        id: "pc1",
        cwd: "/tmp",
        command: "x",
        args: [],
        emit: () => {},
      });
      await session.startAdapter(countingAdapter().adapter);
      (session as unknown as { handleAgentEvent(e: unknown): void }).handleAgentEvent({
        type: "available_commands",
        commands: [{ name: "review", description: "Review" }],
      });
      await session.sendPrompt("/review guests.ts");
      const marked = (items: TimelineItem[]) =>
        items.flatMap((i) => (i.kind === "user_message" ? [[i.text, i.command ?? false]] : []));
      assert.deepEqual(marked(session.data().items), [["/review guests.ts", true]]);
      const replayed = replaySessionLog(readFileSync(sessionLogPath("pc1"), "utf8"));
      assert.deepEqual(marked(replayed?.data.items ?? []), [["/review guests.ts", true]]);
    }),
  );
});

describe("Session compaction", () => {
  it(
    "drops every rewind point when the agent compacts, also on replay",
    withStateDir(async () => {
      const session = new Session({
        id: "r9",
        cwd: "/tmp",
        command: "x",
        args: [],
        emit: () => {},
      });
      await session.startAdapter(countingAdapter().adapter);
      const handle = (session as unknown as { handleAgentEvent(e: unknown): void })
        .handleAgentEvent;
      const idle = () =>
        (session as unknown as { handleTurnState(s: "idle"): Promise<void> }).handleTurnState(
          "idle",
        );
      await session.sendPrompt("first");
      await idle();
      await session.sendPrompt("second");
      handle.call(session, {
        type: "rewind_point",
        point: { acpSessionId: "agent-1", cursorId: "m1" },
      });
      const rewindable = () =>
        session.data().items.filter((i) => i.kind === "user_message" && i.rewindable).length;
      assert.equal(rewindable(), 1);

      handle.call(session, { type: "compacted" });
      assert.equal(rewindable(), 0);
      await idle();
      const replayed = replaySessionLog(readFileSync(sessionLogPath("r9"), "utf8"));
      assert.equal(replayed?.conversation.rewindPoints.size, 0);
      assert.equal(
        replayed?.data.items.some((i) => i.kind === "user_message" && i.rewindable),
        false,
      );
    }),
  );
});

describe("Session background turns", () => {
  it(
    "ends the prompt's turn, shows work the agent does on its own as running, and sends a new prompt at once",
    withStateDir(async () => {
      const session = new Session({
        id: "bg1",
        cwd: "/tmp",
        command: "x",
        args: [],
        emit: () => {},
      });
      const { adapter, calls } = countingAdapter();
      await session.startAdapter(adapter);
      const internals = session as unknown as {
        handleAgentEvent(e: unknown): void;
        handleTurnState(s: "idle", end?: { stopReason?: string }): Promise<void>;
        startBackgroundTurn(): void;
      };
      await session.sendPrompt("run it in the background");
      internals.handleAgentEvent({ type: "agent_message_delta", text: "Started." });
      await internals.handleTurnState("idle", { stopReason: "end_turn" });
      assert.equal(session.info().status, "idle");

      internals.startBackgroundTurn();
      assert.equal(session.info().status, "running");
      internals.handleAgentEvent({ type: "agent_message_delta", text: "It finished." });

      // A prompt is not queued behind the agent's own work: it takes the work over.
      await session.sendPrompt("thanks");
      assert.deepEqual(calls.prompts, ["run it in the background", "thanks"]);
      const kinds = (items: { kind: string }[]) => items.map((i) => i.kind);
      const expected = [
        "user_message",
        "agent_message",
        "turn_end",
        "agent_message",
        "turn_end",
        "user_message",
      ];
      assert.deepEqual(kinds(session.data().items), expected);
      const replayed = replaySessionLog(readFileSync(sessionLogPath("bg1"), "utf8"));
      assert.deepEqual(kinds(replayed?.data.items ?? []), expected);
      assert.equal(replayed?.data.items.find((i) => i.kind === "turn_end")?.stopReason, "end_turn");
    }),
  );
});

describe("Session agent extension data", () => {
  it(
    "merges partial usage updates and persists the merged usage",
    withStateDir(async () => {
      const session = new Session({
        id: "u1",
        cwd: "/tmp",
        command: "x",
        args: [],
        emit: () => {},
      });
      await session.startAdapter(countingAdapter().adapter);
      const handle = (session as unknown as { handleAgentEvent(e: unknown): void })
        .handleAgentEvent;
      handle.call(session, { type: "usage", usage: { context: { share: 0.25 } } });
      handle.call(session, { type: "usage", usage: { cost: { amount: 0.5, unit: "credits" } } });
      assert.deepEqual(session.data().usage, {
        context: { share: 0.25 },
        cost: { amount: 0.5, unit: "credits" },
      });

      await session.sendPrompt("flush");
      await (session as unknown as { handleTurnState(s: "idle"): Promise<void> }).handleTurnState(
        "idle",
      );
      const replayed = replaySessionLog(readFileSync(sessionLogPath("u1"), "utf8"));
      assert.deepEqual(replayed?.data.usage, session.data().usage);
    }),
  );

  it(
    "keeps a tool call's auto-approval across updates that do not repeat it",
    withStateDir(async () => {
      const session = new Session({
        id: "t1",
        cwd: "/tmp",
        command: "x",
        args: [],
        emit: () => {},
      });
      await session.startAdapter(countingAdapter().adapter);
      const handle = (session as unknown as { handleAgentEvent(e: unknown): void })
        .handleAgentEvent;
      handle.call(session, {
        type: "tool_call",
        toolCall: { toolCallId: "c1", title: "ls", status: "pending" },
      });
      handle.call(session, {
        type: "tool_call_update",
        update: { toolCallId: "c1", status: "in_progress", autoApproved: true },
      });
      handle.call(session, {
        type: "tool_call_update",
        update: { toolCallId: "c1", status: "completed" },
      });
      const item = session.data().items.find((i) => i.kind === "tool_call");
      assert.equal(item?.kind === "tool_call" && item.toolCall.autoApproved, true);
    }),
  );

  it(
    "passes an offered permission scope to the agent and drops one it did not offer",
    withStateDir(async () => {
      const session = new Session({
        id: "p1",
        cwd: "/tmp",
        command: "x",
        args: [],
        emit: () => {},
      });
      await session.startAdapter(countingAdapter().adapter);
      const ask = (
        session as unknown as {
          handlePermissionRequest(r: unknown): Promise<unknown>;
        }
      ).handlePermissionRequest.bind(session);
      const prompt = {
        title: "rm x",
        options: [{ optionId: "always", name: "Always allow", kind: "allow_always" }],
        scopes: ["session", "workspace"],
      };

      const first = ask(prompt);
      const [req1] = session.data().permissionRequests;
      assert.deepEqual(req1.scopes, ["session", "workspace"]);
      session.respondToPermission(req1.requestId, "always", "workspace");
      assert.deepEqual(await first, {
        outcome: "selected",
        optionId: "always",
        scope: "workspace",
      });

      const second = ask(prompt);
      const [req2] = session.data().permissionRequests;
      session.respondToPermission(req2.requestId, "always", "user");
      assert.deepEqual(await second, { outcome: "selected", optionId: "always" });
    }),
  );

  it(
    "waits for input the agent asks for while its session still opens",
    withStateDir(async () => {
      const session = new Session({
        id: "p4",
        cwd: "/tmp",
        command: "x",
        args: [],
        emit: () => {},
      });
      const internals = session as unknown as {
        handleElicitationRequest(r: unknown): Promise<unknown>;
      };
      const answer = internals.handleElicitationRequest({ mode: "form", message: "Key?" });
      assert.equal(session.info().status, "waiting_input");
      const [request] = session.data().elicitationRequests;
      session.respondToElicitation(request.requestId, { action: "decline" });
      assert.deepEqual(await answer, { action: "decline" });
      assert.equal(session.info().status, "connecting");
    }),
  );

  it(
    "allows an MCP tool's permission request by config rule and asks for others",
    withStateDir(async () => {
      const session = new Session({
        id: "p3",
        cwd: "/tmp",
        command: "x",
        args: [],
        config: appConfigSchema.parse({ permissions: { allow: [{ tool: "mcpuppet/*" }] } }),
        emit: () => {},
      });
      await session.startAdapter(countingAdapter().adapter);
      const internals = session as unknown as {
        handlePermissionRequest(r: unknown): Promise<unknown>;
      };
      const options = [
        { optionId: "accept", name: "Allow", kind: "allow_once" },
        { optionId: "reject", name: "Deny", kind: "reject_once" },
      ];
      assert.deepEqual(
        await internals.handlePermissionRequest({
          title: "@mcpuppet/fetch_url",
          mcpTool: { server: "mcpuppet", name: "fetch_url" },
          options,
        }),
        { outcome: "selected", optionId: "accept" },
      );

      void internals.handlePermissionRequest({
        title: "@github/create_issue",
        mcpTool: { server: "github", name: "create_issue" },
        options,
      });
      assert.equal(session.data().permissionRequests.length, 1);
    }),
  );

  it(
    "gives an open permission request the diff and target of a later tool call",
    withStateDir(async () => {
      const patches: ServerToUiMessage[] = [];
      const session = new Session({
        id: "p2",
        cwd: "/work",
        command: "x",
        args: [],
        emit: (msg) => patches.push(msg),
      });
      await session.startAdapter(countingAdapter().adapter);
      const internals = session as unknown as {
        handlePermissionRequest(r: unknown): Promise<unknown>;
        handleAgentEvent(e: unknown): void;
      };
      void internals.handlePermissionRequest.call(session, {
        title: "Edit file",
        kind: "edit",
        toolCallId: "c1",
        options: [{ optionId: "ok", name: "Allow", kind: "allow_once" }],
      });
      assert.equal(session.data().permissionRequests[0].toolCall, undefined);

      patches.length = 0;
      const diff = { type: "diff", path: "/work/src/a.ts", oldText: "a", newText: "b" };
      internals.handleAgentEvent.call(session, {
        type: "tool_call",
        toolCall: { toolCallId: "c1", title: "Edit", status: "pending", content: [diff] },
      });
      const [req] = session.data().permissionRequests;
      assert.deepEqual(req.toolCall?.content, [{ type: "diff", path: diff.path }]);
      assert.equal(req.toolCall?.target?.displayPath, "src/a.ts");
      assert.ok(patches.some((m) => JSON.stringify(m).includes('"permissionRequests"')));

      // The highlighted lines follow, in the request and the timeline, without the reported texts.
      const sentDiffs = () => patches.find((m) => m.type === "timeline.diffs");
      const deadline = Date.now() + 5000;
      while (!sentDiffs() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 5));
      assert.equal(sentDiffs()?.diffs[0].diff.additions, 1);
      const shown = session.data().permissionRequests[0].toolCall?.content?.[0];
      assert.ok(shown?.type === "diff" && "diff" in shown && !("newText" in shown));

      // An update that repeats the diff keeps it highlighted, and the log keeps the texts.
      internals.handleAgentEvent.call(session, {
        type: "tool_call_update",
        update: { toolCallId: "c1", status: "completed", content: [{ ...diff }] },
      });
      const item = session.data().items.find((i) => i.kind === "tool_call");
      const kept = item?.kind === "tool_call" ? item.toolCall.content?.[0] : undefined;
      assert.ok(kept?.type === "diff" && "diff" in kept && kept.diff);
      const logged = readFileSync(sessionLogPath(session.id), "utf8");
      assert.ok(logged.includes('"newText":"b"') && !logged.includes('"hunks"'));
    }),
  );
});

describe("Session continue", () => {
  const modelOption = (current: string): ConfigOption => ({
    id: "model",
    name: "Model",
    category: "model",
    currentValue: current,
    options: [
      { value: "fast", name: "Fast" },
      { value: "pro", name: "Pro" },
    ],
  });

  /** End a session that used model "pro" in ACP session "agent-1", then replay its log. */
  async function endedSession() {
    const first = new Session({ id: "k1", cwd: "/tmp", command: "agy", args: [], emit: () => {} });
    const { adapter } = countingAdapter();
    await first.startAdapter({ ...adapter, initialConfigOptions: [modelOption("pro")] });
    await first.sendPrompt("before restart");
    const archived = replaySessionLog(readFileSync(sessionLogPath("k1"), "utf8"));
    assert.ok(archived);
    assert.equal(archived.conversation.acpSessionId, "agent-1");
    assert.deepEqual(archived.facts.configValues, { model: "pro" });
    assert.equal(archived.data.agentName, "mock");
    return Session.fromArchived({ ...archived, data: { ...archived.data } }, () => {});
  }

  /** Continue `previous` with an adapter that starts on model "fast" and reports `restore`. */
  async function continueWith(previous: Session, restore: RestoreOutcome) {
    const session = new Session({
      id: "k1",
      cwd: "/tmp",
      command: "agy",
      args: [],
      emit: () => {},
      continueFrom: previous,
    });
    const set: string[] = [];
    const adapter: AgentAdapter = {
      ...countingAdapter().adapter,
      acpSessionId: restore.kind === "restored" ? "agent-1" : "agent-2",
      restore,
      initialConfigOptions: [modelOption("fast")],
      setConfigOption: async (configId, value) => {
        set.push(`${configId}=${value}`);
        (session as unknown as { handleAgentEvent(e: unknown): void }).handleAgentEvent({
          type: "config_options",
          configOptions: [modelOption(value)],
        });
      },
    };
    await session.startAdapter(adapter);
    return { session, set };
  }

  it(
    "keeps the timeline, reports the restored conversation, and reapplies the saved model",
    withStateDir(async () => {
      const { session, set } = await continueWith(await endedSession(), { kind: "restored" });
      assert.deepEqual(set, ["model=pro"]);
      const items = session.data().items;
      assert.equal(items[0].kind, "user_message");
      assert.deepEqual(session.data().promptHistory, ["before restart"]);
      const last = items[items.length - 1];
      assert.equal(
        last.kind === "notice" && last.message,
        "Continued the agent's earlier conversation.",
      );
      assert.equal(session.info().status, "idle");

      const archived = replaySessionLog(readFileSync(sessionLogPath("k1"), "utf8"));
      assert.equal(archived?.conversation.acpSessionId, "agent-1");
      assert.deepEqual(archived?.facts.configValues, { model: "pro" });
    }),
  );

  it(
    "warns when the agent cannot reopen its session and records the new ACP session",
    withStateDir(async () => {
      const { session } = await continueWith(await endedSession(), {
        kind: "failed",
        reason: "Session not found",
      });
      const last = session.data().items.at(-1);
      assert.equal(last?.kind, "notice");
      assert.match(
        last?.kind === "notice" ? last.message : "",
        /could not reopen.*Session not found/,
      );
      const archived = replaySessionLog(readFileSync(sessionLogPath("k1"), "utf8"));
      assert.equal(archived?.conversation.acpSessionId, "agent-2");
    }),
  );
});

describe("Session restore target", () => {
  it(
    "reopens the agent's conversation on continue only once the agent has produced output",
    withStateDir(async () => {
      const session = new Session({
        id: "r1",
        cwd: "/tmp",
        command: "agy",
        args: [],
        emit: () => {},
      });
      const { adapter } = countingAdapter();
      await session.startAdapter(adapter);
      // No prompt yet, or a prompt the agent never answered: nothing to reopen.
      assert.equal(session.restoreTarget(), undefined);
      await session.sendPrompt("hello");
      assert.equal(session.restoreTarget(), undefined);

      agentSide(session).handleAgentEvent({ type: "agent_message_delta", text: "hi" });
      await agentSide(session).handleTurnState("idle");
      assert.equal(session.restoreTarget(), "agent-1");
    }),
  );
});

describe("Session agent preferences", () => {
  const options = (model: string, effort: string): ConfigOption[] => [
    {
      id: "model",
      name: "Model",
      category: "model",
      currentValue: model,
      options: [
        { value: "fast", name: "Fast" },
        { value: "pro", name: "Pro" },
      ],
    },
    {
      id: "effort",
      name: "Effort",
      category: "thought_level",
      currentValue: effort,
      options: [
        { value: "low", name: "Low" },
        { value: "high", name: "High" },
      ],
    },
  ];

  /** Start a new session for `agentId` on the agent's defaults (fast, low); returns its `set` calls. */
  async function start(id: string, agentId: string, preferences: AgentPreferences) {
    const session = new Session({
      id,
      cwd: "/tmp",
      command: "agent",
      args: [],
      agentPreferences: preferences,
      emit: () => {},
    });
    let current = options("fast", "low");
    const set: string[] = [];
    await session.startAdapter({
      ...countingAdapter().adapter,
      agentId,
      initialConfigOptions: current,
      setConfigOption: async (configId, value) => {
        set.push(`${configId}=${value}`);
        // Picking a model resets the effort, as some agents do.
        current =
          configId === "model"
            ? options(value, "low")
            : current.map((o) => (o.id === configId ? { ...o, currentValue: value } : o));
        agentSide(session).handleAgentEvent({ type: "config_options", configOptions: current });
      },
    });
    return { session, set };
  }

  it(
    "applies explicitly pinned defaults to new sessions of the same agent without auto-saving picks",
    withStateDir(async () => {
      const file = path.join(process.env.BOTDEPOT_STATE_DIR ?? "", "agent-preferences.json");
      const first = await start("p1", "claude", new AgentPreferences(file));

      // Changing a config option for the current session does not overwrite saved defaults.
      await first.session.setConfigOption("model", "pro");
      await first.session.setConfigOption("effort", "high");
      assert.deepEqual(new AgentPreferences(file).get("claude"), {});

      // Explicitly pinning defaults saves them for future sessions of the same agent.
      first.session.setConfigDefault("model", "pro");
      first.session.setConfigDefault("effort", "high");
      assert.deepEqual(new AgentPreferences(file).get("claude"), { model: "pro", effort: "high" });
      assert.deepEqual(first.session.configDefaults(), { model: "pro", effort: "high" });

      const preferences = new AgentPreferences(file);
      const second = await start("p2", "claude", preferences);
      assert.deepEqual(second.set, ["model=pro", "effort=high"]);
      const other = await start("p3", "kiro", preferences);
      assert.deepEqual(other.set, []);

      // Unpinning clears the saved default.
      second.session.setConfigDefault("effort", null);
      assert.deepEqual(new AgentPreferences(file).get("claude"), { model: "pro" });
    }),
  );
});

describe("loadArchivedSessions", () => {
  it(
    "finishes an archive a crash interrupted before the new log took its place",
    withStateDir(async () => {
      const header = { type: "session", id: "r2", cwd: "/tmp", command: "agy", args: [], ts: 1 };
      mkdirSync(sessionDir("r2"), { recursive: true });
      writeFileSync(`${sessionLogPath("r2")}.next`, `${JSON.stringify(header)}\n`);
      assert.equal(loadArchivedSessions()[0]?.data.id, "r2");
      assert.ok(existsSync(sessionLogPath("r2")));
    }),
  );
});

describe("Session steering", () => {
  /** A session whose adapter is in the middle of a turn. */
  async function runningSession(id: string, steer?: SteerOutcome | "refuse") {
    const session = new Session({ id, cwd: "/tmp", command: "agy", args: [], emit: () => {} });
    const { adapter, calls } = countingAdapter(steer);
    await session.startAdapter(adapter);
    await session.sendPrompt("first question");
    return { session, calls };
  }

  const userMessages = (session: Session) =>
    session
      .data()
      .items.flatMap((i) =>
        i.kind === "user_message" ? [{ text: i.text, steered: i.steered }] : [],
      );

  it(
    "sends the message into the running turn and logs it as steered",
    withStateDir(async () => {
      const { session, calls } = await runningSession("st1", "delivered");
      await session.steerPrompt("use the v2 api");
      assert.deepEqual(calls.steers, ["use the v2 api"]);
      assert.deepEqual(userMessages(session), [
        { text: "first question", steered: undefined },
        { text: "use the v2 api", steered: "delivered" },
      ]);
      const replayed = replaySessionLog(readFileSync(sessionLogPath("st1"), "utf8"));
      assert.equal(
        replayed?.data.items.some((i) => i.kind === "user_message" && i.steered === "delivered"),
        true,
      );
    }),
  );

  it(
    "queues the message when the agent cannot steer",
    withStateDir(async () => {
      const { session, calls } = await runningSession("st2");
      await session.steerPrompt("use the v2 api");
      assert.deepEqual(calls.steers, []);
      assert.deepEqual(
        session.data().queuedPrompts.map((p) => p.text),
        ["use the v2 api"],
      );
    }),
  );

  it(
    "sends a normal prompt when the turn ended before the steer arrived",
    withStateDir(async () => {
      const { session, calls } = await runningSession("st3", "not_running");
      await (session as unknown as { handleTurnState(s: "idle"): Promise<void> }).handleTurnState(
        "idle",
      );
      await session.steerPrompt("use the v2 api");
      assert.deepEqual(calls.steers, []);
      assert.deepEqual(calls.prompts, ["first question", "use the v2 api"]);
    }),
  );

  it(
    "queues the message with a warning when the agent refuses it",
    withStateDir(async () => {
      const { session } = await runningSession("st4", "refuse");
      await session.steerPrompt("use the v2 api");
      assert.deepEqual(
        session.data().queuedPrompts.map((p) => p.text),
        ["use the v2 api"],
      );
      assert.ok(session.data().items.some((i) => i.kind === "notice" && i.severity === "warning"));
    }),
  );

  it(
    "moves a queued prompt into the running turn",
    withStateDir(async () => {
      const { session, calls } = await runningSession("st5", "delivered");
      await session.sendPrompt("use the v2 api");
      const [queued] = session.data().queuedPrompts;
      await session.steerQueuedPrompt(queued.id);
      assert.deepEqual(calls.steers, ["use the v2 api"]);
      assert.deepEqual(session.data().queuedPrompts, []);
    }),
  );

  it(
    "tracks pending steers until steer_status marks them delivered or dropped",
    withStateDir(async () => {
      const { session } = await runningSession("st6", "pending");
      const emit = session as unknown as {
        handleAgentEvent(e: unknown): void;
        handleTurnState(s: "idle"): Promise<void>;
      };
      await session.steerPrompt("first steer");
      await session.steerPrompt("second steer");
      const items = session.data().items.filter((i) => i.kind === "user_message");
      assert.deepEqual(
        items.map((i) => ({ text: i.text, steered: i.steered })),
        [
          { text: "first question", steered: undefined },
          { text: "first steer", steered: "pending" },
          { text: "second steer", steered: "pending" },
        ],
      );

      emit.handleAgentEvent({ type: "steer_status", ids: [items[1].id], status: "delivered" });
      emit.handleAgentEvent({ type: "steer_status", ids: [items[2].id], status: "dropped" });
      assert.deepEqual(userMessages(session), [
        { text: "first question", steered: undefined },
        { text: "first steer", steered: "delivered" },
        { text: "second steer", steered: "dropped" },
      ]);

      const replayed = replaySessionLog(readFileSync(sessionLogPath("st6"), "utf8"));
      assert.deepEqual(
        replayed?.data.items
          .filter((i) => i.kind === "user_message")
          .map((i) => ({ text: i.text, steered: i.steered })),
        [
          { text: "first question", steered: undefined },
          { text: "first steer", steered: "delivered" },
          { text: "second steer", steered: "dropped" },
        ],
      );
    }),
  );

  it(
    "tracks steer delivery and cancel drops from steer_queue snapshots",
    withStateDir(async () => {
      const { session } = await runningSession("st7", "pending");
      const emit = session as unknown as {
        handleAgentEvent(e: unknown): void;
        handleTurnState(s: "idle"): Promise<void>;
      };
      await session.steerPrompt("first");
      emit.handleAgentEvent({ type: "steer_queue", remaining: 1 });
      await session.steerPrompt("second");
      emit.handleAgentEvent({ type: "steer_queue", remaining: 2 });
      assert.deepEqual(userMessages(session), [
        { text: "first question", steered: undefined },
        { text: "first", steered: "pending" },
        { text: "second", steered: "pending" },
      ]);

      // Queue shrinks during a running turn -> oldest steer delivered.
      emit.handleAgentEvent({ type: "steer_queue", remaining: 1 });
      assert.deepEqual(userMessages(session), [
        { text: "first question", steered: undefined },
        { text: "first", steered: "delivered" },
        { text: "second", steered: "pending" },
      ]);

      // Cancel clears the remaining queue -> remaining steer marked dropped.
      await session.cancel();
      emit.handleAgentEvent({ type: "steer_queue", remaining: 0 });
      assert.deepEqual(userMessages(session), [
        { text: "first question", steered: undefined },
        { text: "first", steered: "delivered" },
        { text: "second", steered: "dropped" },
      ]);
    }),
  );

  it(
    "marks a steer delivered when the queue drains before the steer call resolves",
    withStateDir(async () => {
      const { session } = await runningSession("st9", "pending");
      const internals = session as unknown as {
        handleAgentEvent(e: unknown): void;
        adapter: { steer(...args: unknown[]): Promise<SteerOutcome> };
      };
      internals.adapter.steer = async () => {
        internals.handleAgentEvent({ type: "steer_queue", remaining: 1 });
        internals.handleAgentEvent({ type: "steer_queue", remaining: 0 });
        return "pending";
      };
      await session.steerPrompt("fast");
      assert.deepEqual(userMessages(session)[1], { text: "fast", steered: "delivered" });
    }),
  );

  it(
    "ignores a cancel that arrives after the turn ended",
    withStateDir(async () => {
      const { session } = await runningSession("st10", "pending");
      const emit = session as unknown as {
        handleAgentEvent(e: unknown): void;
        handleTurnState(s: "running" | "idle"): Promise<void>;
      };
      await emit.handleTurnState("idle");
      await session.cancel();
      await session.sendPrompt("next question");
      await session.steerPrompt("steer");
      emit.handleAgentEvent({ type: "steer_queue", remaining: 1 });
      emit.handleAgentEvent({ type: "steer_queue", remaining: 0 });
      assert.deepEqual(userMessages(session).at(-1), { text: "steer", steered: "delivered" });
    }),
  );

  it(
    "settles leftover pending steers to dropped when the turn ends",
    withStateDir(async () => {
      const { session } = await runningSession("st8", "pending");
      await session.steerPrompt("unanswered");
      assert.deepEqual(userMessages(session)[1], { text: "unanswered", steered: "pending" });
      await (session as unknown as { handleTurnState(s: "idle"): Promise<void> }).handleTurnState(
        "idle",
      );
      assert.deepEqual(userMessages(session)[1], { text: "unanswered", steered: "dropped" });
    }),
  );

  it("drops steers left pending on log replay", () => {
    const raw = [
      JSON.stringify({ type: "session", id: "r1", cwd: "/tmp", command: "agy", args: [], ts: 1 }),
      JSON.stringify({ type: "user_message", id: "u2", text: "stuck", steered: "pending", ts: 3 }),
    ].join("\n");
    const replayed = replaySessionLog(raw);
    assert.deepEqual(
      replayed?.data.items
        .filter((i) => i.kind === "user_message")
        .map((i) => ({ text: i.text, steered: i.steered })),
      [{ text: "stuck", steered: "dropped" }],
    );
  });

  it("accumulates per-message cost when usage events carry addCost", () => {
    const session = new Session({
      id: "u-cost",
      cwd: "/tmp",
      command: "pi",
      args: [],
      emit: () => {},
    });
    const emit = session as unknown as { handleAgentEvent(e: unknown): void };
    emit.handleAgentEvent({
      type: "usage",
      usage: { context: { share: 0.01 }, cost: { amount: 0.001, unit: "USD" } },
      addCost: true,
    });
    emit.handleAgentEvent({
      type: "usage",
      usage: { context: { share: 0.02 }, cost: { amount: 0.0025, unit: "USD" } },
      addCost: true,
    });
    assert.equal(session.data().usage?.context?.share, 0.02);
    assert.equal(session.data().usage?.cost?.unit, "USD");
    assert.ok(Math.abs((session.data().usage?.cost?.amount ?? 0) - 0.0035) < 1e-9);
  });

  it(
    "drops large rawOutput when structured content already carries the tool output",
    withStateDir(async () => {
      const session = new Session({
        id: "u-tool",
        cwd: "/tmp",
        command: "pi",
        args: [],
        emit: () => {},
      });
      const emit = session as unknown as { handleAgentEvent(e: unknown): void };
      const big = "x".repeat(2000);
      emit.handleAgentEvent({
        type: "tool_call",
        toolCall: {
          toolCallId: "t1",
          title: "bash",
          status: "completed",
          content: [{ type: "content", content: { type: "text", text: big } }],
          rawOutput: { content: [{ type: "text", text: big }], structuredContent: { output: big } },
        },
      });
      emit.handleAgentEvent({
        type: "tool_call",
        toolCall: {
          toolCallId: "t2",
          title: "bash",
          status: "completed",
          content: [{ type: "content", content: { type: "text", text: "ok" } }],
          rawOutput: { exit_code: 0 },
        },
      });
      emit.handleAgentEvent({
        type: "tool_call",
        toolCall: {
          toolCallId: "t3",
          title: "bash",
          status: "failed",
          rawOutput: { error: big },
        },
      });
      const tools = session
        .data()
        .items.filter((i) => i.kind === "tool_call")
        .map((i) => i.toolCall);
      assert.equal(tools[0]?.rawOutput, undefined);
      assert.deepEqual(tools[1]?.rawOutput, { exit_code: 0 });
      assert.deepEqual(tools[2]?.rawOutput, { error: big });
    }),
  );

  it(
    "keeps agent items above the pending steers, live and replayed",
    withStateDir(async () => {
      const upserts: Array<{ id: string; beforeId?: string }> = [];
      const session = new Session({
        id: "st-order",
        cwd: "/tmp",
        command: "pi",
        args: [],
        emit: (m) => {
          if (m.type === "timeline.add" || m.type === "timeline.update")
            upserts.push({ id: m.item.id, beforeId: "beforeId" in m ? m.beforeId : undefined });
        },
      });
      const { adapter } = countingAdapter("pending");
      await session.startAdapter(adapter);
      await session.sendPrompt("initial");

      const emit = session as unknown as {
        handleAgentEvent(e: unknown): void;
        handleTurnState(s: "idle"): Promise<void>;
      };
      await session.steerPrompt("first steer");
      await session.steerPrompt("second steer");
      const [s1, s2] = session
        .data()
        .items.filter((i) => i.kind === "user_message" && i.steered === "pending");

      // Pre-steer tool call arrives before s1 is delivered -> inserts before s1.
      emit.handleAgentEvent({
        type: "tool_call",
        toolCall: { toolCallId: "pre", title: "Read file", status: "completed" },
      });
      assert.equal(upserts.at(-1)?.beforeId, s1.id);

      // s1 delivered -> post-s1 reply inserts between s1 and pending s2.
      emit.handleAgentEvent({ type: "steer_status", ids: [s1.id], status: "delivered" });
      emit.handleAgentEvent({ type: "agent_message_delta", text: "after s1" });
      assert.equal(upserts.at(-1)?.beforeId, s2.id);

      // s2 dropped on turn end.
      await emit.handleTurnState("idle");

      const order = (items: typeof session extends { data(): { items: infer T } } ? T : never) =>
        items.map((i) =>
          i.kind === "user_message"
            ? `${i.text}:${i.steered ?? "normal"}`
            : i.kind === "tool_call"
              ? `tool:${i.toolCall.toolCallId}`
              : i.kind === "agent_message"
                ? `msg:${i.text}`
                : i.kind,
        );

      const expected = [
        "initial:normal",
        "tool:pre",
        "first steer:delivered",
        "msg:after s1",
        "second steer:dropped",
      ];
      assert.deepEqual(order(session.data().items), expected);

      const replayed = replaySessionLog(readFileSync(sessionLogPath("st-order"), "utf8"));
      assert.deepEqual(order(replayed?.data.items ?? []), expected);
    }),
  );
});

describe("Session log order", () => {
  /** Timeline order of a live session next to the order its log replays in. */
  async function orders(id: string, run: (session: Session) => void) {
    const session = new Session({ id, cwd: "/tmp", command: "x", args: [], emit: () => {} });
    await session.startAdapter(countingAdapter().adapter);
    await session.sendPrompt("go");
    run(session);
    await agentSide(session).handleTurnState("idle");
    const replayed = replaySessionLog(readFileSync(sessionLogPath(id), "utf8"));
    const order = (items: TimelineItem[] = []) =>
      items.map((i) => ("text" in i ? i.text : i.kind === "notice" ? i.message : i.id));
    return { live: order(session.data().items), replayed: order(replayed?.data.items) };
  }

  it(
    "keeps parallel tool calls in the order they started",
    withStateDir(async () => {
      const { live, replayed } = await orders("lo1", (session) => {
        const agent = agentSide(session);
        for (const toolCallId of ["a", "b"]) {
          agent.handleAgentEvent({
            type: "tool_call",
            toolCall: { toolCallId, title: toolCallId, status: "in_progress" },
          });
        }
        agent.handleAgentEvent({ type: "agent_message_delta", text: "meanwhile" });
        for (const toolCallId of ["b", "a"]) {
          agent.handleAgentEvent({
            type: "tool_call_update",
            update: { toolCallId, status: "completed" },
          });
        }
      });
      assert.deepEqual(live.slice(0, 4), ["go", "tool:a", "tool:b", "meanwhile"]);
      assert.deepEqual(replayed, live);
    }),
  );

  it(
    "keeps what is added while a steer is pending in place",
    withStateDir(async () => {
      const id = "lo-steer";
      const session = new Session({ id, cwd: "/tmp", command: "x", args: [], emit: () => {} });
      await session.startAdapter(countingAdapter("pending").adapter);
      await session.sendPrompt("go");
      const agent = agentSide(session);
      await session.steerPrompt("first");
      session.pushNotice("info", "note");
      await session.steerPrompt("second");
      agent.handleAgentEvent({ type: "agent_message_delta", text: "reply" });
      const steers = session.data().items.filter((i) => i.kind === "user_message" && i.steered);
      for (const steer of steers.reverse()) {
        agent.handleAgentEvent({ type: "steer_status", ids: [steer.id], status: "delivered" });
      }
      await agent.handleTurnState("idle");

      const texts = (items: TimelineItem[] = []) =>
        items.map((i) => ("text" in i ? i.text : i.kind === "notice" ? i.message : i.id));
      const live = texts(session.data().items);
      assert.deepEqual(live, ["go", "reply", "first", "note", "second"]);
      const replayed = replaySessionLog(readFileSync(sessionLogPath(id), "utf8"));
      assert.deepEqual(texts(replayed?.data.items), live);
    }),
  );

  it(
    "keeps a reply and a thought above what is added while they stream",
    withStateDir(async () => {
      const { live, replayed } = await orders("lo2", (session) => {
        const agent = agentSide(session);
        agent.handleAgentEvent({ type: "agent_thought_delta", text: "think" });
        session.pushNotice("info", "during thought");
        agent.handleAgentEvent({ type: "agent_thought_delta", text: "ing" });
        agent.handleAgentEvent({ type: "agent_message_delta", text: "rep" });
        session.pushNotice("info", "during reply");
        agent.handleAgentEvent({ type: "agent_message_delta", text: "ly" });
      });
      assert.deepEqual(live.slice(0, 5), [
        "go",
        "thinking",
        "during thought",
        "reply",
        "during reply",
      ]);
      assert.deepEqual(replayed, live);
    }),
  );
});

describe("Session unfinished tool calls", () => {
  it(
    "are cancelled after a crash and when the agent disconnects",
    withStateDir(async () => {
      const session = new Session({
        id: "ut1",
        cwd: "/tmp",
        command: "x",
        args: [],
        emit: () => {},
      });
      await session.startAdapter(countingAdapter().adapter);
      await session.sendPrompt("go");
      agentSide(session).handleAgentEvent({
        type: "tool_call",
        toolCall: { toolCallId: "a", title: "a", status: "in_progress" },
      });
      const tool = (items: TimelineItem[] = []) => {
        const item = items.find((i) => i.kind === "tool_call");
        return item?.kind === "tool_call" ? item.toolCall : undefined;
      };
      const replayed = () =>
        tool(replaySessionLog(readFileSync(sessionLogPath("ut1"), "utf8"))?.data.items);

      // The log as a crash leaves it: the call started and nothing settled it.
      assert.equal(replayed()?.status, "cancelled");
      assert.equal(replayed()?.completedAt, undefined);

      (session as unknown as { onDisconnect(): void }).onDisconnect();
      assert.equal(tool(session.data().items)?.status, "cancelled");
      assert.deepEqual(replayed(), tool(session.data().items));
    }),
  );
});

describe("Session activity time", () => {
  it(
    "moves only on visible activity and broadcasts it while the session is idle",
    withStateDir(async () => {
      const emitted: ServerToUiMessage[] = [];
      const session = new Session({
        id: "a1",
        cwd: "/tmp",
        command: "agy",
        args: [],
        emit: (msg) => emitted.push(msg),
      });
      const { adapter } = countingAdapter();
      await session.startAdapter(adapter);
      const agent = agentSide(session);
      await session.sendPrompt("hi");
      agent.handleAgentEvent({ type: "agent_message_delta", text: "reply" });
      await agent.handleTurnState("idle");
      const afterTurn = session.info().updatedAt;
      const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

      await tick();
      agent.handleAgentEvent({ type: "available_commands", commands: [] });
      agent.handleAgentEvent({ type: "usage", usage: { context: { share: 0.1 } } });
      agent.handleAgentEvent({ type: "current_mode", modeId: "plan" });
      session.rename("Renamed");
      assert.equal(session.info().updatedAt, afterTurn);

      await tick();
      emitted.length = 0;
      agent.handleAgentEvent({ type: "notice", severity: "info", message: "Later notice" });
      const info = emitted.findLast((m) => m.type === "session.info");
      assert.ok(info?.type === "session.info" && info.session.updatedAt > afterTurn);
    }),
  );
});

describe("Session MCP contact", () => {
  it(
    "warns once when an agent offered MCP ends turns without reaching it, and not after contact",
    withStateDir(async () => {
      const open = async (id: string) => {
        const session = new Session({
          id,
          cwd: "/tmp",
          command: "x",
          args: [],
          emit: () => {},
          mcpServers: [],
        });
        await session.startAdapter(countingAdapter().adapter);
        return session;
      };
      const internals = (session: Session) =>
        session as unknown as {
          handleTurnState(s: "idle", end?: { stopReason?: string }): Promise<void>;
        };
      const warnings = (session: Session) =>
        session.data().items.filter((i) => i.kind === "notice" && i.severity === "warning");

      const unreached = await open("mcp1");
      await internals(unreached).handleTurnState("idle", { stopReason: "cancelled" });
      await internals(unreached).handleTurnState("idle", {});
      assert.equal(warnings(unreached).length, 0);
      await internals(unreached).handleTurnState("idle", { stopReason: "end_turn" });
      await internals(unreached).handleTurnState("idle", { stopReason: "end_turn" });
      assert.equal(warnings(unreached).length, 1);

      const reached = await open("mcp2");
      reached.noteMcpContact();
      await internals(reached).handleTurnState("idle", { stopReason: "end_turn" });
      assert.equal(warnings(reached).length, 0);
    }),
  );
});
