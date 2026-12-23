/** Unit tests for `Guests`: session names, invites, mention parsing, message routing, and team chat limits. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  ArtifactEntry,
  PromptAttachment,
  PromptReference,
  TimelineItem,
} from "../../../../src/protocol/ws-ui.ts";
import type { SessionLogRecord } from "../../../../src/server/conversation/session-log.ts";
import { sessionName } from "../../../../src/server/conversation/session-name.ts";
import {
  type GuestHostCallbacks,
  type GuestSessionRef,
  Guests,
} from "../../../../src/server/sessions/guests.ts";
import { parseLeadingMentions, type TeamPost } from "../../../../src/shared/team-frame.ts";

interface Harness {
  guests: Guests;
  sessions: Map<string, GuestSessionRef>;
  logs: Array<{ sessionId: string; record: SessionLogRecord }>;
  linksChanged: string[];
  /** `onMemberChanged` calls as `[sessionId, name, change]`. */
  members: Array<[string, string, string]>;
  delivered: Array<{ hostId: string; item: Extract<TimelineItem, { kind: "agent_message" }> }>;
  notes: Array<{
    hostId: string;
    item: Extract<TimelineItem, { kind: "agent_message" }>;
    post: TeamPost;
  }>;
  sent: Array<{ senderId: string; item: Extract<TimelineItem, { kind: "agent_message" }> }>;
  woken: Array<{
    targetId: string;
    from: { name: string; sessionId: string; agentName?: string };
    message: string;
    recordInTimeline?: boolean;
  }>;
  notices: Array<{ sessionId: string; severity: string; message: string }>;
  emittedArtifacts: Array<{ sessionId: string; artifactId: string }>;
  dispatched: Array<{
    guestId: string;
    fromSession: { sessionId: string; title: string };
    displayText: string;
    promptText: string;
    attachments?: PromptAttachment[];
    references?: PromptReference[];
  }>;
  copiedAttachments: Array<{ from: string; to: string; id: string }>;
}

function makeHarness(limits = { posts: 3, minutes: 0 }, clock = { now: 0 }): Harness {
  const sessions = new Map<string, GuestSessionRef>([
    [
      "8a1bbb12",
      {
        id: "8a1bbb12",
        title: "Coder",
        agentName: "Claude Code",
        status: "idle",
        artifacts: new Map(),
      },
    ],
    [
      "c3f901a4",
      {
        id: "c3f901a4",
        title: "Reviewer",
        agentName: "Antigravity",
        status: "idle",
        artifacts: new Map(),
      },
    ],
    [
      "deadbeef",
      {
        id: "deadbeef",
        title: "Frontend",
        agentName: "Kiro",
        status: "idle",
        artifacts: new Map(),
      },
    ],
  ]);
  const logs: Harness["logs"] = [];
  const linksChanged: string[] = [];
  const delivered: Harness["delivered"] = [];
  const notes: Harness["notes"] = [];
  const sent: Harness["sent"] = [];
  const woken: Harness["woken"] = [];
  const notices: Harness["notices"] = [];
  const members: Harness["members"] = [];
  const emittedArtifacts: Harness["emittedArtifacts"] = [];
  const dispatched: Harness["dispatched"] = [];
  const copiedAttachments: Harness["copiedAttachments"] = [];

  const callbacks: GuestHostCallbacks = {
    getSession: (id) => sessions.get(id),
    listSessions: () => sessions.values(),
    appendLog: (sessionId, record) => logs.push({ sessionId, record }),
    onLinksChanged: (hostSessionId) => linksChanged.push(hostSessionId),
    onMemberChanged: (sessionId, name, change) => members.push([sessionId, name, change]),
    deliverGuestMessage: (hostId, item) => delivered.push({ hostId, item }),
    deliverGuestNote: (hostId, item, post) => notes.push({ hostId, item, post }),
    recordSentMessage: (senderId, item) => sent.push({ senderId, item }),
    wakeAgent: (targetId, from, message, recordInTimeline) =>
      woken.push({ targetId, from, message, recordInTimeline }),
    deliverUserPrompt: (guestId, fromSession, displayText, promptText, attachments, references) =>
      dispatched.push({ guestId, fromSession, displayText, promptText, attachments, references }),
    pushNotice: (sessionId, severity, message) => notices.push({ sessionId, severity, message }),
    emitArtifact: (sessionId, artifact) =>
      emittedArtifacts.push({ sessionId, artifactId: artifact.id }),
    copyAttachment: (from, to, id) => copiedAttachments.push({ from, to, id }),
  };

  return {
    guests: new Guests(callbacks, { limits: () => limits, now: () => clock.now }),
    sessions,
    logs,
    linksChanged,
    members,
    delivered,
    notes,
    sent,
    woken,
    notices,
    emittedArtifacts,
    dispatched,
    copiedAttachments,
  };
}

describe("session names and mentions", () => {
  it("makes a name from the title", () => {
    assert.equal(sessionName("Attach reconnect"), "attach-reconnect");
    assert.equal(sessionName("  API Reviewer!  "), "api-reviewer");
    assert.equal(sessionName("Café über"), "cafe-uber");
    assert.equal(sessionName("!!!"), "session");
  });

  it("numbers a title whose name another session has, and never yields a reserved name", () => {
    const h = makeHarness();
    assert.equal(h.guests.uniqueTitle("new00001", "Fresh"), "Fresh");
    assert.equal(h.guests.uniqueTitle("new00001", "reviewer"), "reviewer 2");
    assert.equal(h.guests.uniqueTitle("c3f901a4", "Reviewer"), "Reviewer");
    assert.equal(h.guests.uniqueTitle("new00001", "User"), "User 2");
    h.sessions.set("aaaa0002", {
      id: "aaaa0002",
      title: "Reviewer 2",
      status: "idle",
      artifacts: new Map(),
    });
    assert.equal(h.guests.uniqueTitle("new00001", "Reviewer"), "Reviewer 3");
    assert.equal(h.guests.nameTakenBy("new00001", "REVIEWER")?.id, "c3f901a4");
    assert.equal(h.guests.nameTakenBy("c3f901a4", "Reviewer"), undefined);
  });

  it("parses one or more leading linked mentions and ignores non-leading or unknown ones", () => {
    const linked = new Set(["reviewer", "frontend"]);
    assert.deepEqual(parseLeadingMentions("@reviewer Check this", linked), {
      names: ["reviewer"],
      rest: "Check this",
    });
    assert.deepEqual(parseLeadingMentions("@reviewer @frontend @reviewer Compare", linked), {
      names: ["reviewer", "frontend"],
      rest: "Compare",
    });
    assert.deepEqual(parseLeadingMentions("@src/app.ts Explain", linked), {
      names: [],
      rest: "@src/app.ts Explain",
    });
    assert.deepEqual(parseLeadingMentions("Ask @reviewer later", linked), {
      names: [],
      rest: "Ask @reviewer later",
    });
  });
});

describe("Guests coordinator", () => {
  it("invites by @name only, locks names while in a team, and hydrates skipping deleted sessions", () => {
    const h = makeHarness();
    assert.equal(h.guests.invite("8a1bbb12", "@coder").ok, false);
    assert.equal(h.guests.invite("8a1bbb12", "@nobody").ok, false);
    // A session id is not a name.
    assert.equal(h.guests.invite("8a1bbb12", "c3f901a4").ok, false);
    assert.equal(h.guests.inTeam("8a1bbb12"), false);

    assert.equal(h.guests.invite("8a1bbb12", "@reviewer").ok, true);
    assert.equal(h.guests.invite("8a1bbb12", "@reviewer").ok, false);
    assert.equal(h.guests.canMessage("8a1bbb12", "c3f901a4"), true);
    assert.equal(h.guests.canMessage("c3f901a4", "8a1bbb12"), true);
    assert.equal(h.guests.canMessage("8a1bbb12", "deadbeef"), false);
    assert.deepEqual(h.logs[0]?.record, {
      type: "guest_invite",
      guestSessionId: "c3f901a4",
      ts: h.logs[0]?.record.ts,
    });
    // Both sides refresh: the host lists its guest, the guest lists its host.
    assert.deepEqual(h.linksChanged, ["8a1bbb12", "c3f901a4"]);
    assert.equal(h.guests.inTeam("8a1bbb12"), true);
    assert.equal(h.guests.inTeam("c3f901a4"), true);
    assert.deepEqual(
      h.guests.listHosts("c3f901a4").map((m) => m.name),
      ["coder"],
    );
    assert.match(h.notices.at(-1)?.message ?? "", /@coder invited this session .* as @reviewer/);

    assert.deepEqual(h.guests.part("8a1bbb12", "@reviewer"), {
      ok: true,
      sessionId: "c3f901a4",
      left: false,
    });
    assert.equal(h.guests.canMessage("8a1bbb12", "c3f901a4"), false);
    assert.equal(h.guests.inTeam("c3f901a4"), false);
    assert.equal(h.logs[1]?.record.type, "guest_uninvite");
    assert.match(h.notices.at(-1)?.message ?? "", /@coder removed this session/);

    // A guest leaves its host's chat; the link is logged on the host.
    h.guests.invite("8a1bbb12", "@reviewer");
    assert.deepEqual(h.guests.part("c3f901a4", "coder"), {
      ok: true,
      sessionId: "8a1bbb12",
      left: true,
    });
    assert.equal(h.guests.inTeam("8a1bbb12"), false);
    assert.deepEqual(
      [h.logs.at(-1)?.sessionId, h.logs.at(-1)?.record.type],
      ["8a1bbb12", "guest_uninvite"],
    );
    assert.deepEqual(
      [h.notices.at(-1)?.sessionId, h.notices.at(-1)?.message],
      ["8a1bbb12", "@reviewer left this chat."],
    );
    assert.equal(h.guests.part("c3f901a4", "coder").ok, false);

    // With invites both ways, parting one keeps the other, so neither agent hears "left".
    h.guests.invite("8a1bbb12", "@reviewer");
    h.guests.invite("c3f901a4", "@coder");
    h.members.length = 0;
    assert.equal(h.guests.part("8a1bbb12", "@reviewer").ok, true);
    assert.equal(h.guests.canMessage("8a1bbb12", "c3f901a4"), true);
    assert.deepEqual(h.members, []);
    assert.equal(h.guests.part("8a1bbb12", "@reviewer").ok, true);
    assert.deepEqual(h.members, [
      ["c3f901a4", "coder", "left"],
      ["8a1bbb12", "reviewer", "left"],
    ]);

    const h2 = makeHarness();
    h2.guests.hydrate([
      { id: "8a1bbb12", guests: new Set(["c3f901a4", "99999999"]) },
      { id: "c3f901a4", guests: new Set() },
    ]);
    assert.deepEqual(
      h2.guests.listGuests("8a1bbb12").map((g) => g.name),
      ["reviewer"],
    );
  });

  it("writes guest_uninvite to host logs when a guest session is deleted", () => {
    const h = makeHarness();
    h.guests.invite("8a1bbb12", "@reviewer");
    h.logs.length = 0;

    h.guests.removeSession("c3f901a4");
    assert.equal(h.guests.listGuests("8a1bbb12").length, 0);
    assert.equal(h.guests.inTeam("8a1bbb12"), false);
    assert.deepEqual(
      h.logs.map((l) => [l.sessionId, l.record.type]),
      [["8a1bbb12", "guest_uninvite"]],
    );
  });

  it("routes send_message to='user' without waking the host, by @name when the guest has several hosts", () => {
    const h = makeHarness();
    h.guests.invite("8a1bbb12", "@reviewer");

    assert.equal(
      h.guests.sendAgentMessage("c3f901a4", { to: "user", message: "Looks good." }).isError,
      undefined,
    );
    assert.equal(h.woken.length, 0);
    assert.equal(h.delivered.length, 0);
    assert.equal(h.notes[0]?.hostId, "8a1bbb12");
    assert.deepEqual(h.notes[0]?.item.from, {
      sessionId: "c3f901a4",
      name: "@reviewer",
      agentName: "Antigravity",
      to: "you",
    });
    // The host agent later reads the note as a post to the user, from the guest's session.
    assert.deepEqual(h.notes[0]?.post, {
      from: "@reviewer",
      sessionId: "c3f901a4",
      to: "user",
      body: "Looks good.",
    });
    // The sender's own timeline shows what it sent and where.
    assert.deepEqual(h.sent[0]?.item.from, {
      sessionId: "c3f901a4",
      name: "@reviewer",
      agentName: "Antigravity",
      to: "you in @coder",
    });

    h.guests.invite("deadbeef", "@reviewer");
    const ambiguous = h.guests.sendAgentMessage("c3f901a4", { to: "user", message: "Which?" });
    assert.equal(ambiguous.isError, true);
    assert.match(ambiguous.text, /session_id.*8a1bbb12 \(@coder\), deadbeef \(@frontend\)/);

    const picked = h.guests.sendAgentMessage("c3f901a4", {
      to: "user",
      session_id: "deadbeef",
      message: "For frontend.",
    });
    assert.equal(picked.isError, undefined);
    assert.equal(h.notes[1]?.hostId, "deadbeef");

    // An @name already names one session; a different session_id beside it is refused.
    const mismatched = h.guests.sendAgentMessage("c3f901a4", {
      to: "@coder",
      session_id: "deadbeef",
      message: "Hi",
    });
    assert.equal(mismatched.isError, true);
    assert.match(mismatched.text, /^Session "deadbeef" is not @coder's session\.$/);
  });

  it("addresses linked agents by @name both ways and enforces the post limit until a user prompt", () => {
    const h = makeHarness({ posts: 2, minutes: 0 });
    h.guests.invite("8a1bbb12", "@reviewer");

    // Host to guest: wakes the guest, nothing extra in the host timeline.
    assert.equal(
      h.guests.sendAgentMessage("8a1bbb12", { to: "@reviewer", message: "Review diff" }).isError,
      undefined,
    );
    assert.equal(h.delivered.length, 0);
    assert.deepEqual(h.woken[0], {
      targetId: "c3f901a4",
      from: { name: "@coder", sessionId: "8a1bbb12", agentName: "Claude Code" },
      message: "Review diff",
      recordInTimeline: true,
    });

    // Guest to host, by the host's name: shows in the host timeline and wakes the host.
    assert.equal(
      h.guests.sendAgentMessage("c3f901a4", { to: "coder", message: "Found 1 bug" }).isError,
      undefined,
    );
    assert.equal(h.delivered[0]?.item.from?.to, "@coder");
    assert.equal(h.woken[1]?.targetId, "8a1bbb12");

    const blocked = h.guests.sendAgentMessage("8a1bbb12", { to: "@reviewer", message: "Again" });
    assert.equal(blocked.isError, true);
    assert.equal(
      blocked.text,
      "Team limit reached: 2 agent posts since the user's last prompt. Check in with the user before continuing.",
    );
    h.guests.sendAgentMessage("c3f901a4", { to: "@coder", message: "Again" });
    assert.deepEqual(
      h.notices.filter((n) => n.message.startsWith("Team chat paused")),
      [
        {
          sessionId: "8a1bbb12",
          severity: "warning",
          message:
            "Team chat paused: it reached 2 agent posts since your last prompt. Send a prompt to continue.",
        },
      ],
    );

    h.guests.resetBudgets("c3f901a4");
    assert.equal(
      h.guests.sendAgentMessage("8a1bbb12", { to: "@reviewer", message: "After reset" }).isError,
      undefined,
    );

    const unknown = h.guests.sendAgentMessage("8a1bbb12", { to: "@frontend", message: "Hi" });
    assert.equal(unknown.isError, true);
    assert.equal(unknown.text, "No linked agent @frontend. Linked: @reviewer.");
  });

  it("stops agent posts once the minutes since the user's last prompt run out", () => {
    const clock = { now: 0 };
    const h = makeHarness({ posts: 0, minutes: 30 }, clock);
    h.guests.invite("8a1bbb12", "@reviewer");
    const post = () => h.guests.sendAgentMessage("8a1bbb12", { to: "@reviewer", message: "Hi" });

    assert.equal(post().isError, undefined);
    clock.now = 29 * 60_000;
    assert.equal(post().isError, undefined);
    clock.now = 30 * 60_000;
    assert.match(post().text, /^Team limit reached: 30 minutes since/);

    // A prompt before the session hosted a chat leaves no stale budget behind.
    h.guests.part("8a1bbb12", "@reviewer");
    h.guests.resetBudgets("8a1bbb12");
    clock.now += 45 * 60_000;
    h.guests.invite("8a1bbb12", "@reviewer");
    assert.equal(post().isError, undefined);

    // The minutes count from the user's prompt, not from the first post after it.
    h.guests.resetBudgets("8a1bbb12");
    clock.now += 30 * 60_000;
    assert.equal(post().isError, true);
    h.guests.resetBudgets("8a1bbb12");
    assert.equal(post().isError, undefined);
  });

  it("copies attachments and frames forwarded guest prompts as messages from the user", () => {
    const h = makeHarness();
    h.guests.invite("8a1bbb12", "@reviewer");

    const attachments: PromptAttachment[] = [
      { id: "1111-2222.png", mimeType: "image/png", name: "shot.png", size: 4 },
    ];
    h.guests.dispatchUserPrompt("8a1bbb12", ["reviewer"], "Check this", attachments, undefined);

    assert.deepEqual(h.copiedAttachments, [
      { from: "8a1bbb12", to: "c3f901a4", id: "1111-2222.png" },
    ]);
    assert.equal(h.dispatched[0]?.guestId, "c3f901a4");
    assert.equal(h.dispatched[0]?.displayText, "Check this");
    assert.equal(
      h.dispatched[0]?.promptText,
      `<botdepot-team-msg from="user" session_id="8a1bbb12" to="@reviewer">\nCheck this\n</botdepot-team-msg>`,
    );
  });

  it("routes a user's @name prompt from a guest session to its host", () => {
    const h = makeHarness();
    h.guests.invite("8a1bbb12", "@reviewer");

    const res = h.guests.dispatchUserPrompt("c3f901a4", ["coder"], "Done?", undefined, undefined);

    assert.equal(res.dispatched, 1);
    assert.equal(h.dispatched[0]?.guestId, "8a1bbb12");
    assert.equal(h.dispatched[0]?.fromSession.sessionId, "c3f901a4");

    // The host answers that user by naming the guest's session; unnamed, it has no host to post to.
    assert.equal(
      h.guests.sendAgentMessage("8a1bbb12", { to: "user", message: "Yes" }).isError,
      true,
    );
    const answer = h.guests.sendAgentMessage("8a1bbb12", {
      to: "user",
      session_id: "c3f901a4",
      message: "Yes",
    });
    assert.equal(answer.isError, undefined);
    assert.equal(h.notes[0]?.hostId, "c3f901a4");
    assert.equal(h.woken.length, 0);
  });

  it("emits both sides' earlier artifacts on invite and reports ended guests on dispatch", () => {
    const h = makeHarness();
    const reviewer = h.sessions.get("c3f901a4");
    assert.ok(reviewer);
    (reviewer.artifacts as Map<string, ArtifactEntry>).set("arch", {
      kind: "diagram",
      id: "arch",
      rev: 1,
      diagnostics: [],
      updatedAt: 100,
    });

    const coder = h.sessions.get("8a1bbb12");
    assert.ok(coder);
    (coder.artifacts as Map<string, ArtifactEntry>).set("plan", {
      kind: "diagram",
      id: "plan",
      rev: 1,
      diagnostics: [],
      updatedAt: 100,
    });

    assert.equal(h.guests.invite("8a1bbb12", "@reviewer").ok, true);
    assert.deepEqual(h.emittedArtifacts, [
      { sessionId: "c3f901a4", artifactId: "arch" },
      { sessionId: "8a1bbb12", artifactId: "plan" },
    ]);

    reviewer.status = "ended";
    const res = h.guests.dispatchUserPrompt("8a1bbb12", ["reviewer"], "Ping", undefined, undefined);
    assert.equal(res.dispatched, 0);
    const hostNotices = h.notices.filter((n) => n.sessionId === "8a1bbb12");
    assert.equal(hostNotices.length, 1);
    assert.equal(hostNotices[0]?.severity, "error");
    assert.match(hostNotices[0]?.message ?? "", /@reviewer has ended/);
  });
});
