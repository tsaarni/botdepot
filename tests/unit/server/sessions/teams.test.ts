/** Unit tests for `Teams`: session names, membership, mention parsing, message routing, and team chat limits. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  ArtifactEntry,
  PromptAttachment,
  PromptReference,
  TimelineItem,
} from "../../../../src/protocol/ws-ui.ts";
import { sessionName } from "../../../../src/server/conversation/session-name.ts";
import {
  type TeamCallbacks,
  type TeamSessionRef,
  Teams,
} from "../../../../src/server/sessions/teams.ts";
import { parseLeadingMentions, type TeamPost } from "../../../../src/shared/team-frame.ts";

interface Harness {
  teams: Teams;
  sessions: Map<string, TeamSessionRef>;
  /** `setTeam` calls as `[sessionId, team id]`. */
  changes: Array<[string, string | undefined]>;
  /** `onMemberChanged` calls as `[sessionId, name, change]`. */
  members: Array<[string, string, string]>;
  notes: Array<{
    targetId: string;
    item: Extract<TimelineItem, { kind: "agent_message" }>;
    post: TeamPost;
  }>;
  sent: Array<{ senderId: string; item: Extract<TimelineItem, { kind: "agent_message" }> }>;
  woken: Array<{
    targetId: string;
    from: { name: string; sessionId: string; agentName?: string };
    message: string;
  }>;
  notices: Array<{ sessionId: string; severity: string; message: string }>;
  emittedArtifacts: Array<{ sessionId: string; artifactId: string }>;
  dispatched: Array<{
    targetId: string;
    fromSession: { sessionId: string; title: string };
    displayText: string;
    promptText: string;
    attachments?: PromptAttachment[];
    references?: PromptReference[];
  }>;
  copiedAttachments: Array<{ from: string; to: string; id: string }>;
}

function makeHarness(limits = { posts: 3, minutes: 0 }, clock = { now: 0 }): Harness {
  const sessions = new Map<string, TeamSessionRef>([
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
  const changes: Harness["changes"] = [];
  const notes: Harness["notes"] = [];
  const sent: Harness["sent"] = [];
  const woken: Harness["woken"] = [];
  const notices: Harness["notices"] = [];
  const members: Harness["members"] = [];
  const emittedArtifacts: Harness["emittedArtifacts"] = [];
  const dispatched: Harness["dispatched"] = [];
  const copiedAttachments: Harness["copiedAttachments"] = [];

  const callbacks: TeamCallbacks = {
    getSession: (id) => sessions.get(id),
    listSessions: () => sessions.values(),
    setTeam: (sessionId, team) => {
      const session = sessions.get(sessionId);
      if (session) session.team = team;
      changes.push([sessionId, team?.id]);
    },
    onTeamChanged: () => {},
    onMemberChanged: (sessionId, name, change) => members.push([sessionId, name, change]),
    deliverNote: (targetId, item, post) => notes.push({ targetId, item, post }),
    recordSentMessage: (senderId, item) => sent.push({ senderId, item }),
    wakeAgent: (targetId, from, message) => woken.push({ targetId, from, message }),
    deliverUserPrompt: (targetId, fromSession, displayText, promptText, attachments, references) =>
      dispatched.push({ targetId, fromSession, displayText, promptText, attachments, references }),
    pushNotice: (sessionId, severity, message) => notices.push({ sessionId, severity, message }),
    emitArtifact: (sessionId, artifact) =>
      emittedArtifacts.push({ sessionId, artifactId: artifact.id }),
    copyAttachment: (from, to, id) => copiedAttachments.push({ from, to, id }),
  };

  return {
    teams: new Teams(callbacks, { limits: () => limits, now: () => clock.now }),
    sessions,
    changes,
    members,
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
    assert.equal(h.teams.uniqueTitle("new00001", "Fresh"), "Fresh");
    assert.equal(h.teams.uniqueTitle("new00001", "reviewer"), "reviewer 2");
    assert.equal(h.teams.uniqueTitle("c3f901a4", "Reviewer"), "Reviewer");
    assert.equal(h.teams.uniqueTitle("new00001", "User"), "User 2");
    h.sessions.set("aaaa0002", {
      id: "aaaa0002",
      title: "Reviewer 2",
      status: "idle",
      artifacts: new Map(),
    });
    assert.equal(h.teams.uniqueTitle("new00001", "Reviewer"), "Reviewer 3");
    assert.equal(h.teams.nameTakenBy("new00001", "REVIEWER")?.id, "c3f901a4");
    assert.equal(h.teams.nameTakenBy("c3f901a4", "Reviewer"), undefined);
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

const CODER = "8a1bbb12";
const REVIEWER = "c3f901a4";
const FRONTEND = "deadbeef";

describe("Teams", () => {
  it("puts two sessions in one team of equals, and ends it when one is left", () => {
    const h = makeHarness();
    assert.equal(h.teams.add(CODER, CODER).ok, false);
    assert.equal(h.teams.add(CODER, "99999999").ok, false);
    const reviewer = h.sessions.get(REVIEWER) as TeamSessionRef;
    reviewer.status = "ended";
    assert.equal(h.teams.add(CODER, REVIEWER).ok, false);
    reviewer.status = "idle";
    assert.equal(h.teams.inTeam(CODER), false);

    assert.equal(h.teams.add(CODER, REVIEWER).ok, true);
    assert.equal(h.teams.add(REVIEWER, CODER).ok, false);
    assert.deepEqual(h.teams.teammateNames(CODER), ["reviewer"]);
    assert.deepEqual(h.teams.teammateNames(REVIEWER), ["coder"]);
    const teamId = h.sessions.get(CODER)?.team?.id;
    assert.ok(teamId);
    assert.deepEqual(h.changes, [
      [CODER, teamId],
      [REVIEWER, teamId],
    ]);

    // A third member reaches both, whoever added it, and the others hear about it.
    h.notices.length = 0;
    h.members.length = 0;
    assert.equal(h.teams.add(REVIEWER, FRONTEND).ok, true);
    assert.deepEqual(h.teams.teammateNames(FRONTEND), ["coder", "reviewer"]);
    assert.deepEqual(
      h.notices.filter((n) => n.sessionId === CODER).map((n) => n.message),
      ["@frontend joined the team."],
    );
    assert.deepEqual(h.members, [
      [CODER, "frontend", "joined"],
      [FRONTEND, "coder", "joined"],
      [REVIEWER, "frontend", "joined"],
      [FRONTEND, "reviewer", "joined"],
    ]);

    // Any member can remove any other.
    assert.equal(h.teams.remove(FRONTEND, CODER).ok, true);
    assert.equal(h.teams.inTeam(CODER), false);
    assert.deepEqual(h.teams.teammateNames(FRONTEND), ["reviewer"]);
    assert.equal(h.teams.remove(FRONTEND, CODER).ok, false);

    h.changes.length = 0;
    assert.equal(h.teams.remove(REVIEWER, REVIEWER).ok, true);
    assert.equal(h.teams.inTeam(FRONTEND), false);
    assert.deepEqual(h.changes, [
      [REVIEWER, undefined],
      [FRONTEND, undefined],
    ]);
    assert.equal(h.teams.remove(REVIEWER, REVIEWER).ok, false);
  });

  it("joins the other's team without one of its own, and else moves the other over", () => {
    const h = makeHarness();
    h.teams.add(CODER, REVIEWER);
    h.teams.add(FRONTEND, REVIEWER);
    assert.deepEqual(h.teams.teammateNames(FRONTEND), ["coder", "reviewer"]);

    h.sessions.set("aaaa0002", {
      id: "aaaa0002",
      title: "Docs",
      status: "idle",
      artifacts: new Map(),
    });
    h.sessions.set("aaaa0003", {
      id: "aaaa0003",
      title: "Tests",
      status: "idle",
      artifacts: new Map(),
    });
    h.teams.add("aaaa0002", "aaaa0003");
    h.teams.add("aaaa0002", REVIEWER);
    assert.deepEqual(h.teams.teammateNames("aaaa0002"), ["tests", "reviewer"]);
    assert.deepEqual(h.teams.teammateNames(CODER), ["frontend"]);
    assert.equal(
      h.notices.filter((n) => n.sessionId === CODER).at(-1)?.message,
      "@reviewer moved to another team.",
    );
  });

  it("restores teams in joining order, ending one whose other members are gone", () => {
    const h = makeHarness();
    const join = (sessionId: string, id: string, joinedAt: number) => {
      const session = h.sessions.get(sessionId);
      if (session) session.team = { id, joinedAt };
    };
    h.sessions.set("aaaa0002", {
      id: "aaaa0002",
      title: "Docs",
      status: "ended",
      artifacts: new Map(),
    });
    join(CODER, "t1", 30);
    join(REVIEWER, "t1", 20);
    join("aaaa0002", "t1", 10);
    join(FRONTEND, "t2", 10);
    h.teams.restore();
    // In the order they joined, whatever order the sessions load in.
    assert.deepEqual(h.teams.teammateNames(CODER), ["docs", "reviewer"]);
    assert.equal(h.teams.inTeam(FRONTEND), false);
    assert.deepEqual(h.changes, [[FRONTEND, undefined]]);
  });

  it("posts to a teammate's user without waking its agent, only with that session's id", () => {
    const h = makeHarness();
    h.teams.add(CODER, REVIEWER);

    const unnamed = h.teams.sendAgentMessage(REVIEWER, { to: "user", message: "Which?" });
    assert.equal(unnamed.isError, true);
    assert.match(unnamed.text, /your own user in your normal reply.*8a1bbb12 \(@coder\)/);
    const stranger = h.teams.sendAgentMessage(REVIEWER, {
      to: "user",
      session_id: FRONTEND,
      message: "Hi",
    });
    assert.match(stranger.text, /"deadbeef" is not in this team/);

    const sent = h.teams.sendAgentMessage(REVIEWER, {
      to: "user",
      session_id: CODER,
      message: "Looks good.",
    });
    assert.equal(sent.isError, undefined);
    assert.equal(h.woken.length, 0);
    assert.equal(h.notes[0]?.targetId, CODER);
    const from = { sessionId: REVIEWER, name: "@reviewer", agentName: "Antigravity" };
    assert.deepEqual(h.notes[0]?.item.from, { ...from, to: "you" });
    // The coder's agent later reads the note as a post to the user, from the reviewer's session.
    assert.deepEqual(h.notes[0]?.post, {
      from: "@reviewer",
      sessionId: REVIEWER,
      to: "user",
      body: "Looks good.",
    });
    // The sender's own timeline shows what it sent and where.
    assert.deepEqual(h.sent[0]?.item.from, { ...from, to: "you in @coder" });

    // An @name already names one session; a different session_id beside it is refused.
    const mismatched = h.teams.sendAgentMessage(REVIEWER, {
      to: "@coder",
      session_id: FRONTEND,
      message: "Hi",
    });
    assert.equal(mismatched.text, 'Session "deadbeef" is not @coder\'s session.');
  });

  it("wakes teammates by @name and shares one post limit until a user prompt", () => {
    const h = makeHarness({ posts: 2, minutes: 0 });
    h.teams.add(CODER, REVIEWER);
    h.teams.add(CODER, FRONTEND);
    const post = (from: string, to: string) =>
      h.teams.sendAgentMessage(from, { to, message: "Review diff" });

    assert.equal(post(CODER, "@reviewer").isError, undefined);
    assert.deepEqual(h.woken[0], {
      targetId: REVIEWER,
      from: { name: "@coder", sessionId: CODER, agentName: "Claude Code" },
      message: "Review diff",
    });
    // Two members that the same session added reach each other.
    assert.equal(post(REVIEWER, "frontend").isError, undefined);
    assert.equal(h.woken[1]?.targetId, FRONTEND);

    assert.equal(
      post(FRONTEND, "@coder").text,
      "Team limit reached: 2 agent posts since the user's last prompt. Check in with the user before continuing.",
    );
    post(CODER, "@reviewer");
    const paused = h.notices.filter((n) => n.message.startsWith("Team chat paused"));
    assert.deepEqual(
      paused.map((n) => n.sessionId),
      [CODER, REVIEWER, FRONTEND],
    );

    h.teams.resetBudget(REVIEWER);
    assert.equal(post(CODER, "@reviewer").isError, undefined);
    assert.equal(
      post(CODER, "@nobody").text,
      "No teammate @nobody. Teammates: @reviewer, @frontend.",
    );
  });

  it("stops agent posts once the minutes since the user's last prompt run out", () => {
    const clock = { now: 0 };
    const h = makeHarness({ posts: 0, minutes: 30 }, clock);
    h.teams.add(CODER, REVIEWER);
    const post = () => h.teams.sendAgentMessage(CODER, { to: "@reviewer", message: "Hi" });

    assert.equal(post().isError, undefined);
    clock.now = 29 * 60_000;
    assert.equal(post().isError, undefined);
    clock.now = 30 * 60_000;
    assert.match(post().text, /^Team limit reached: 30 minutes since/);

    // A new team starts with a fresh budget.
    h.teams.remove(CODER, REVIEWER);
    clock.now += 45 * 60_000;
    h.teams.add(CODER, REVIEWER);
    assert.equal(post().isError, undefined);

    // The minutes count from the user's prompt, not from the first post after it.
    h.teams.resetBudget(CODER);
    clock.now += 30 * 60_000;
    assert.equal(post().isError, true);
    h.teams.resetBudget(CODER);
    assert.equal(post().isError, undefined);
  });

  it("forwards a user's @name prompt with its attachments, framed as from the user", () => {
    const h = makeHarness();
    h.teams.add(CODER, REVIEWER);

    const attachments: PromptAttachment[] = [
      { id: "1111-2222.png", mimeType: "image/png", name: "shot.png", size: 4 },
    ];
    h.teams.dispatchUserPrompt(CODER, ["reviewer"], "Check this", attachments, undefined);
    assert.deepEqual(h.copiedAttachments, [{ from: CODER, to: REVIEWER, id: "1111-2222.png" }]);
    assert.equal(h.dispatched[0]?.targetId, REVIEWER);
    assert.equal(h.dispatched[0]?.fromSession.sessionId, CODER);
    assert.equal(h.dispatched[0]?.displayText, "Check this");
    assert.equal(
      h.dispatched[0]?.promptText,
      `<botdepot-team-msg from="user" session_id="8a1bbb12" to="@reviewer">\nCheck this\n</botdepot-team-msg>`,
    );
  });

  it("emits the members' earlier artifacts on joining and reports ended teammates on dispatch", () => {
    const h = makeHarness();
    const diagram = (id: string): ArtifactEntry => ({
      kind: "diagram",
      id,
      rev: 1,
      diagnostics: [],
      updatedAt: 100,
    });
    const reviewer = h.sessions.get(REVIEWER);
    const coder = h.sessions.get(CODER);
    assert.ok(reviewer && coder);
    (reviewer.artifacts as Map<string, ArtifactEntry>).set("arch", diagram("arch"));
    (coder.artifacts as Map<string, ArtifactEntry>).set("plan", diagram("plan"));

    assert.equal(h.teams.add(CODER, REVIEWER).ok, true);
    assert.deepEqual(h.emittedArtifacts, [
      { sessionId: REVIEWER, artifactId: "arch" },
      { sessionId: CODER, artifactId: "plan" },
    ]);

    reviewer.status = "ended";
    const res = h.teams.dispatchUserPrompt(CODER, ["reviewer"], "Ping", undefined, undefined);
    assert.equal(res.dispatched, 0);
    const notice = h.notices.filter((n) => n.sessionId === CODER).at(-1);
    assert.equal(notice?.severity, "error");
    assert.match(notice?.message ?? "", /@reviewer has ended/);
  });
});
