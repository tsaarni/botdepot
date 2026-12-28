/**
 * Teams across session lifecycles: for each way one of two teammates can end, continue,
 * reconnect, be deleted, or outlive a server restart, check what every kind of message does and
 * what each side is told. Real `Session`s and `Teams` with the server's wiring; fake agents.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import type { SessionStatus } from "../../../../src/protocol/ws-ui.ts";
import { sessionLogPath } from "../../../../src/server/base/session-files.ts";
import { replaySessionLog } from "../../../../src/server/conversation/session-replay.ts";
import { Session } from "../../../../src/server/sessions/session.ts";
import { teamCallbacks } from "../../../../src/server/sessions/team-callbacks.ts";
import { Teams } from "../../../../src/server/sessions/teams.ts";
import { countingAdapter } from "../counting-adapter.ts";
import { withTempEnvDir } from "../temp-env.ts";

const CODER = "a0000001";
const REVIEWER = "b0000002";

/** A fake agent that records the prompts it receives. */
function fakeAgent(agentName: string) {
  const { adapter, calls } = countingAdapter();
  return {
    adapter: {
      ...adapter,
      agentName,
      agentId: agentName,
      acpSessionId: `acp-${agentName}`,
      features: { ...adapter.features, canRestore: true, canFork: false },
    },
    prompts: calls.prompts,
  };
}

/** What a session's agent and the server do to it; reached the way the adapter's callbacks are. */
function internals(session: Session) {
  return session as unknown as {
    onDisconnect(): void;
    setStatus(status: SessionStatus): void;
    handleTurnState(state: "idle"): Promise<void>;
  };
}

/**
 * "Coder" (Claude Code), which added "Reviewer" (Antigravity) to its team, both live, with the steps the server takes for each lifecycle event.
 */
async function team() {
  const sessions = new Map<string, Session>();
  let teams = new Teams(teamCallbacks(sessions));
  const agents = new Map<string, ReturnType<typeof fakeAgent>>();
  const names: Record<string, [string, string]> = {
    [CODER]: ["Coder", "Claude Code"],
    [REVIEWER]: ["Reviewer", "Antigravity"],
  };

  async function launch(id: string, continueFrom?: Session) {
    const [title, agentName] = names[id];
    const session = new Session({
      id,
      cwd: "/tmp",
      title,
      command: "mock",
      args: [],
      emit: () => {},
      teams,
      ...(continueFrom ? { continueFrom } : {}),
    });
    sessions.set(id, session);
    const agent = fakeAgent(agentName);
    agents.set(id, agent);
    await session.startAdapter(agent.adapter);
  }

  await launch(CODER);
  await launch(REVIEWER);
  assert.equal(teams.add(CODER, REVIEWER).ok, true);

  const steps = {
    endCoder: () => internals(sessions.get(CODER) as Session).onDisconnect(),
    endReviewer: () => internals(sessions.get(REVIEWER) as Session).onDisconnect(),
    reconnectReviewer: () => internals(sessions.get(REVIEWER) as Session).setStatus("disconnected"),
    continueCoder: () => launch(CODER, sessions.get(CODER)),
    continueReviewer: () => launch(REVIEWER, sessions.get(REVIEWER)),
    deleteCoder: () => remove(CODER),
    deleteReviewer: () => remove(REVIEWER),
    /** Agents are gone after a restart; sessions and links come back from their logs. */
    restart: () => {
      const ids = [...sessions.keys()];
      sessions.clear();
      teams = new Teams(teamCallbacks(sessions));
      const archived = ids.flatMap((id) => {
        const replayed = replaySessionLog(readFileSync(sessionLogPath(id), "utf8"));
        return replayed ? [replayed] : [];
      });
      for (const a of archived)
        sessions.set(
          a.data.id,
          Session.fromArchived(a, () => {}, teams),
        );
      teams.restore();
    },
  };

  function remove(id: string) {
    teams.removeSession(id);
    sessions.get(id)?.dispose();
    sessions.delete(id);
  }

  return {
    steps,
    get teams() {
      return teams;
    },
    session: (id: string) => sessions.get(id),
    /** Prompts the agent behind `id` received since it was last launched. */
    prompts: (id: string) => agents.get(id)?.prompts ?? [],
    notices: (id: string) =>
      (sessions.get(id)?.data().items ?? []).flatMap((i) =>
        i.kind === "notice" ? [i.message] : [],
      ),
  };
}

type Team = Awaited<ReturnType<typeof team>>;
type Step = keyof Team["steps"];
/**
 * `ok`: delivered; `refused`: the sender is told why; `coder`: no teammate by that name, so the coder's
 * agent got it; `-`: the sender is gone or its agent has ended, so it cannot send.
 */
type Outcome = "ok" | "refused" | "coder" | "-";

/** True when the agent behind `id` can make tool calls: its session exists and has not ended. */
function canSend(t: Team, id: string): boolean {
  const status = t.session(id)?.info().status;
  return status !== undefined && status !== "ended" && status !== "error";
}

/** Rename `id`: refused with a notice while it is in a team chat, done once it is not. */
async function renameProbe(t: Team, id: string): Promise<Outcome> {
  const session = t.session(id);
  if (!session) return "-";
  session.rename("Renamed");
  if (session.info().title === "Renamed") return "ok";
  assert.match(t.notices(id).at(-1) ?? "", /in a team, so its name stays fixed/);
  return "refused";
}

/** Each probe sends one kind of message or renames a session in a fresh team, and reports what happened. */
const probes: Record<string, (t: Team) => Promise<Outcome>> = {
  async userAsksReviewer(t) {
    const coder = t.session(CODER);
    if (!coder) return "-";
    const before = { reviewer: t.prompts(REVIEWER).length, coder: t.prompts(CODER).length };
    await coder.sendPrompt("@reviewer check the diff");
    if (t.prompts(REVIEWER).length > before.reviewer) return "ok";
    if (t.prompts(CODER).length > before.coder) return "coder";
    assert.match(
      t.notices(CODER).at(-1) ?? "",
      /@reviewer (has ended|is reconnecting).*did not get this prompt/,
    );
    return "refused";
  },
  async reviewerAnswersUser(t) {
    if (!canSend(t, REVIEWER)) return "-";
    const res = t.teams.sendAgentMessage(REVIEWER, {
      to: "user",
      session_id: CODER,
      message: "Looks fine.",
    });
    if (res.isError) return "refused";
    const items = t.session(CODER)?.data().items ?? [];
    assert.ok(items.some((i) => i.kind === "agent_message" && i.text === "Looks fine."));
    return "ok";
  },
  async reviewerWakesCoder(t) {
    if (!canSend(t, REVIEWER)) return "-";
    const before = t.prompts(CODER).length;
    const res = t.teams.sendAgentMessage(REVIEWER, {
      to: `@${t.teams.nameOf(CODER)}`,
      message: "Found a bug.",
    });
    if (res.isError) {
      assert.equal(t.prompts(CODER).length, before);
      return "refused";
    }
    assert.match(t.prompts(CODER).at(-1) ?? "", /Found a bug\./);
    return "ok";
  },
  async coderWakesReviewer(t) {
    if (!canSend(t, CODER)) return "-";
    const before = t.prompts(REVIEWER).length;
    const res = t.teams.sendAgentMessage(CODER, { to: "@reviewer", message: "Please review." });
    if (res.isError) {
      assert.equal(t.prompts(REVIEWER).length, before);
      return "refused";
    }
    assert.match(t.prompts(REVIEWER).at(-1) ?? "", /Please review\./);
    return "ok";
  },
  renameCoder: (t) => renameProbe(t, CODER),
  renameReviewer: (t) => renameProbe(t, REVIEWER),
};

interface Scenario {
  steps: Step[];
  /** Outcome of each probe, in `probes` order. */
  outcomes: [Outcome, Outcome, Outcome, Outcome, Outcome, Outcome];
  /** The reviewer's status as the coder's header shows it, or `none` once unlinked. */
  coderSeesReviewer: SessionStatus | "none" | "-";
  /** The coder's status as the reviewer's header shows it. */
  reviewerSeesCoder: SessionStatus | "none" | "-";
  /** Notices the latest step left in each timeline. */
  coderNotice?: RegExp;
  reviewerNotice?: RegExp;
}

const scenarios: Record<string, Scenario> = {
  "both live": {
    steps: [],
    outcomes: ["ok", "ok", "ok", "ok", "refused", "refused"],
    coderSeesReviewer: "idle",
    reviewerSeesCoder: "idle",
    reviewerNotice: /@coder added this session to its team as @reviewer\./,
  },
  "reviewer ended": {
    steps: ["endReviewer"],
    outcomes: ["refused", "-", "-", "refused", "refused", "refused"],
    coderSeesReviewer: "ended",
    reviewerSeesCoder: "idle",
    coderNotice: /@reviewer ended\. Messages to it fail until you continue its session\./,
  },
  "reviewer reconnecting": {
    steps: ["reconnectReviewer"],
    // Its agent lives on behind the dropped link, so it can still send; nothing reaches it until
    // it is back, and no notice marks a passing reconnect: the header's status icon does.
    outcomes: ["refused", "ok", "ok", "refused", "refused", "refused"],
    coderSeesReviewer: "disconnected",
    reviewerSeesCoder: "idle",
  },
  "reviewer continued": {
    steps: ["endReviewer", "continueReviewer"],
    outcomes: ["ok", "ok", "ok", "ok", "refused", "refused"],
    coderSeesReviewer: "idle",
    reviewerSeesCoder: "idle",
    coderNotice: /@reviewer is back\./,
  },
  "reviewer deleted": {
    steps: ["deleteReviewer"],
    outcomes: ["coder", "-", "-", "refused", "ok", "-"],
    coderSeesReviewer: "none",
    reviewerSeesCoder: "-",
    coderNotice: /@reviewer's session was deleted, so it left the team\./,
  },
  "coder ended": {
    steps: ["endCoder"],
    // The user can still ask a reviewer from an ended coder, and read its answers there.
    outcomes: ["ok", "ok", "refused", "-", "refused", "refused"],
    coderSeesReviewer: "idle",
    reviewerSeesCoder: "ended",
    reviewerNotice: /@coder ended\. Messages to it fail until you continue its session\./,
  },
  "coder continued": {
    steps: ["endCoder", "continueCoder"],
    outcomes: ["ok", "ok", "ok", "ok", "refused", "refused"],
    coderSeesReviewer: "idle",
    reviewerSeesCoder: "idle",
    reviewerNotice: /@coder is back\./,
  },
  "coder deleted": {
    steps: ["deleteCoder"],
    outcomes: ["-", "refused", "refused", "-", "-", "ok"],
    coderSeesReviewer: "-",
    reviewerSeesCoder: "none",
    reviewerNotice: /@coder's session was deleted, so it left the team\./,
  },
  "server restarted": {
    steps: ["restart"],
    outcomes: ["refused", "-", "-", "-", "refused", "refused"],
    coderSeesReviewer: "ended",
    reviewerSeesCoder: "ended",
  },
  "server restarted, both continued": {
    steps: ["restart", "continueCoder", "continueReviewer"],
    outcomes: ["ok", "ok", "ok", "ok", "refused", "refused"],
    coderSeesReviewer: "idle",
    reviewerSeesCoder: "idle",
    coderNotice: /@reviewer is back\./,
  },
  "reviewer deleted, server restarted": {
    steps: ["deleteReviewer", "restart", "continueCoder"],
    outcomes: ["coder", "-", "-", "refused", "ok", "-"],
    coderSeesReviewer: "none",
    reviewerSeesCoder: "-",
  },
};

/** Run `body` with session logs in a temporary state directory. */
function withStateDir(body: () => Promise<void>) {
  return withTempEnvDir("BOTDEPOT_STATE_DIR", body);
}

async function teamAfter(steps: Step[]) {
  const t = await team();
  for (const step of steps) await t.steps[step]();
  return t;
}

describe("team lifecycle", () => {
  for (const [name, scenario] of Object.entries(scenarios)) {
    describe(name, () => {
      it("shows each side the other's state and says what changed", () =>
        withStateDir(async () => {
          const t = await teamAfter(scenario.steps);
          const coder = t.session(CODER)?.info();
          const reviewer = t.session(REVIEWER)?.info();
          const seenReviewer = coder ? (coder.team?.[0]?.status ?? "none") : "-";
          const seenCoder = reviewer ? (reviewer.team?.[0]?.status ?? "none") : "-";
          assert.equal(seenReviewer, scenario.coderSeesReviewer);
          assert.equal(seenCoder, scenario.reviewerSeesCoder);
          if (scenario.coderNotice)
            assert.match(t.notices(CODER).at(-1) ?? "", scenario.coderNotice);
          if (scenario.reviewerNotice) {
            assert.match(t.notices(REVIEWER).at(-1) ?? "", scenario.reviewerNotice);
          }
        }));

      const names = Object.keys(probes);
      for (const [i, probe] of names.entries()) {
        it(`${probe}: ${scenario.outcomes[i]}`, () =>
          withStateDir(async () => {
            const t = await teamAfter(scenario.steps);
            assert.equal(await probes[probe](t), scenario.outcomes[i]);
          }));
      }
    });
  }
});

describe("team membership", () => {
  it("keeps the team and its joining order across /clear and a restart, and leaves copies out", () =>
    withStateDir(async () => {
      const t = await team();
      const memberships = () => [CODER, REVIEWER].map((id) => t.session(id)?.teamRef().team);
      const before = memberships();
      assert.ok(before[0] && before[1] && before[0].joinedAt < before[1].joinedAt);

      const coder = t.session(CODER) as Session;
      await coder.sendPrompt("Hello.");
      await internals(coder).handleTurnState("idle");
      await coder.sendPrompt("/clear");
      assert.equal(
        coder.data().items.some((i) => i.kind === "user_message"),
        false,
      );
      const copy = coder.copyLog("c0000003", "Copy");
      assert.equal(
        copy.records.some((r) => r.type === "team"),
        false,
      );

      t.steps.restart();
      assert.deepEqual(memberships(), before);
    }));
});

describe("team context", () => {
  it("gives an agent the exchange with its teammate it was not sent, on its next prompt", () =>
    withStateDir(async () => {
      const t = await team();
      const coder = t.session(CODER) as Session;
      const idle = () => internals(coder).handleTurnState("idle");

      await coder.sendPrompt("@reviewer Check the backoff.");
      assert.equal(t.prompts(CODER).length, 0);
      assert.equal(t.prompts(REVIEWER).length, 1);
      t.teams.sendAgentMessage(REVIEWER, {
        to: "user",
        session_id: CODER,
        message: "Backoff never resets.",
      });
      assert.equal(t.prompts(CODER).length, 0);

      // A slash command must reach the agent as typed.
      await coder.sendPrompt("/usage");
      assert.equal(t.prompts(CODER).at(-1), "/usage");
      await idle();

      await coder.sendPrompt("Fix what @reviewer found.");
      const prompt = t.prompts(CODER).at(-1) ?? "";
      const order = [
        '<botdepot-team-hello you="@coder">',
        '<botdepot-team-join member="@reviewer">\nTo post to @reviewer, call send_message(to="@reviewer"',
        `<botdepot-team-msg from="user" session_id="${CODER}" to="@reviewer">\nCheck the backoff.\n</botdepot-team-msg>`,
        `<botdepot-team-msg from="@reviewer" session_id="${REVIEWER}" to="user">\nBackoff never resets.\n</botdepot-team-msg>`,
        "Fix what @reviewer found.",
      ].map((part) => prompt.indexOf(part));
      assert.ok(
        order.every((pos, i) => pos >= 0 && (i === 0 || pos > order[i - 1])),
        prompt,
      );
      await idle();

      await coder.sendPrompt("Thanks.");
      assert.equal(t.prompts(CODER).at(-1), "Thanks.");
      await idle();

      // A member who leaves after the intro is announced once, with the next prompt.
      await coder.sendPrompt("/part @reviewer");
      await coder.sendPrompt("Carry on.");
      assert.equal(
        t.prompts(CODER).at(-1),
        '<botdepot-team-part member="@reviewer"/>\n\nCarry on.',
      );
    }));
});
