/**
 * Group chat across session lifecycles: for each way a linked host or guest can end, continue,
 * reconnect, be deleted, or outlive a server restart, check what every kind of message does and
 * what each side is told. Real `Session`s and `Guests` with the server's wiring; fake agents.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { SessionStatus } from "../../../src/protocol/ws-ui.ts";
import type { AgentAdapter } from "../../../src/server/agent-adapter.ts";
import { sessionGuestCallbacks } from "../../../src/server/guest-callbacks.ts";
import { Guests } from "../../../src/server/guests.ts";
import { Session } from "../../../src/server/session.ts";
import { replaySessionLog, sessionLogPath } from "../../../src/server/store.ts";

const HOST = "a0000001";
const GUEST = "b0000002";

/** A fake agent that records the prompts it receives. */
function fakeAgent(agentName: string) {
  const prompts: string[] = [];
  const adapter: AgentAdapter = {
    agentName,
    agentId: agentName,
    features: {
      canSteer: false,
      canRestore: true,
      canFork: false,
      canCompact: false,
      acceptedAttachmentTypes: [],
    },
    initialConfigOptions: [],
    acpSessionId: `acp-${agentName}`,
    sendPrompt: async (text) => {
      prompts.push(text);
    },
    steer: async () => "delivered",
    newSession: async () => [],
    forkAt: async () => [],
    compact: async () => {},
    cancel: async () => {},
    setConfigOption: async () => {},
    close: () => {},
  };
  return { adapter, prompts };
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
 * A host "Coder" (Claude Code) that invited a guest "Reviewer" (Antigravity) as `@reviewer`,
 * both live, with the steps the server takes for each lifecycle event.
 */
async function team() {
  const sessions = new Map<string, Session>();
  let guests = new Guests(sessionGuestCallbacks(sessions));
  const agents = new Map<string, ReturnType<typeof fakeAgent>>();
  const names: Record<string, [string, string]> = {
    [HOST]: ["Coder", "Claude Code"],
    [GUEST]: ["Reviewer", "Antigravity"],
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
      guests,
      ...(continueFrom ? { continueFrom } : {}),
    });
    sessions.set(id, session);
    const agent = fakeAgent(agentName);
    agents.set(id, agent);
    await session.startAdapter(agent.adapter);
  }

  await launch(HOST);
  await launch(GUEST);
  assert.equal(guests.invite(HOST, `@${guests.nameOf(GUEST)}`).ok, true);

  const steps = {
    endHost: () => internals(sessions.get(HOST) as Session).onDisconnect(),
    endGuest: () => internals(sessions.get(GUEST) as Session).onDisconnect(),
    reconnectGuest: () => internals(sessions.get(GUEST) as Session).setStatus("disconnected"),
    continueHost: () => launch(HOST, sessions.get(HOST)),
    continueGuest: () => launch(GUEST, sessions.get(GUEST)),
    deleteHost: () => remove(HOST),
    deleteGuest: () => remove(GUEST),
    /** Agents are gone after a restart; sessions and links come back from their logs. */
    restart: () => {
      const ids = [...sessions.keys()];
      sessions.clear();
      guests = new Guests(sessionGuestCallbacks(sessions));
      const archived = ids.flatMap((id) => {
        const replayed = replaySessionLog(readFileSync(sessionLogPath(id), "utf8"));
        return replayed ? [replayed] : [];
      });
      for (const a of archived)
        sessions.set(
          a.data.id,
          Session.fromArchived(a, () => {}, guests),
        );
      guests.hydrate(archived.map((a) => ({ id: a.data.id, guests: a.guests })));
    },
  };

  function remove(id: string) {
    guests.removeSession(id);
    sessions.get(id)?.dispose();
    sessions.delete(id);
  }

  return {
    steps,
    get guests() {
      return guests;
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
 * `ok`: delivered; `refused`: the sender is told why; `host`: no guest by that name, so the host
 * agent got it; `-`: the sender is gone or its agent has ended, so it cannot send.
 */
type Outcome = "ok" | "refused" | "host" | "-";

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
  assert.match(t.notices(id).at(-1) ?? "", /in a team chat, so its name stays fixed/);
  return "refused";
}

/** Each probe sends one kind of message or renames a session in a fresh team, and reports what happened. */
const probes: Record<string, (t: Team) => Promise<Outcome>> = {
  async userAsksGuest(t) {
    const host = t.session(HOST);
    if (!host) return "-";
    const before = { guest: t.prompts(GUEST).length, host: t.prompts(HOST).length };
    await host.sendPrompt("@reviewer check the diff");
    if (t.prompts(GUEST).length > before.guest) return "ok";
    if (t.prompts(HOST).length > before.host) return "host";
    assert.match(
      t.notices(HOST).at(-1) ?? "",
      /@reviewer (has ended|is reconnecting).*did not get this prompt/,
    );
    return "refused";
  },
  async guestAnswersUser(t) {
    if (!canSend(t, GUEST)) return "-";
    const res = t.guests.sendAgentMessage(GUEST, { to: "user", message: "Looks fine." });
    if (res.isError) return "refused";
    const items = t.session(HOST)?.data().items ?? [];
    assert.ok(items.some((i) => i.kind === "agent_message" && i.text === "Looks fine."));
    return "ok";
  },
  async guestWakesHost(t) {
    if (!canSend(t, GUEST)) return "-";
    const before = t.prompts(HOST).length;
    const res = t.guests.sendAgentMessage(GUEST, {
      to: `@${t.guests.nameOf(HOST)}`,
      message: "Found a bug.",
    });
    if (res.isError) {
      assert.equal(t.prompts(HOST).length, before);
      return "refused";
    }
    assert.match(t.prompts(HOST).at(-1) ?? "", /Found a bug\./);
    return "ok";
  },
  async hostWakesGuest(t) {
    if (!canSend(t, HOST)) return "-";
    const before = t.prompts(GUEST).length;
    const res = t.guests.sendAgentMessage(HOST, { to: "@reviewer", message: "Please review." });
    if (res.isError) {
      assert.equal(t.prompts(GUEST).length, before);
      return "refused";
    }
    assert.match(t.prompts(GUEST).at(-1) ?? "", /Please review\./);
    return "ok";
  },
  renameHost: (t) => renameProbe(t, HOST),
  renameGuest: (t) => renameProbe(t, GUEST),
};

interface Scenario {
  steps: Step[];
  /** Outcome of each probe, in `probes` order. */
  outcomes: [Outcome, Outcome, Outcome, Outcome, Outcome, Outcome];
  /** The guest's status as the host's header shows it, or `none` once unlinked. */
  hostSeesGuest: SessionStatus | "none" | "-";
  /** The host's status as the guest's header shows it. */
  guestSeesHost: SessionStatus | "none" | "-";
  /** Notices the latest step left in each timeline. */
  hostNotice?: RegExp;
  guestNotice?: RegExp;
}

const scenarios: Record<string, Scenario> = {
  "both live": {
    steps: [],
    outcomes: ["ok", "ok", "ok", "ok", "refused", "refused"],
    hostSeesGuest: "idle",
    guestSeesHost: "idle",
    guestNotice: /@coder invited this session into its team chat as @reviewer\./,
  },
  "guest ended": {
    steps: ["endGuest"],
    outcomes: ["refused", "-", "-", "refused", "refused", "refused"],
    hostSeesGuest: "ended",
    guestSeesHost: "idle",
    hostNotice: /@reviewer ended\. Messages to it fail until you continue its session\./,
  },
  "guest reconnecting": {
    steps: ["reconnectGuest"],
    // Its agent lives on behind the dropped link, so it can still send; nothing reaches it until
    // it is back, and no notice marks a passing reconnect: the header's status icon does.
    outcomes: ["refused", "ok", "ok", "refused", "refused", "refused"],
    hostSeesGuest: "disconnected",
    guestSeesHost: "idle",
  },
  "guest continued": {
    steps: ["endGuest", "continueGuest"],
    outcomes: ["ok", "ok", "ok", "ok", "refused", "refused"],
    hostSeesGuest: "idle",
    guestSeesHost: "idle",
    hostNotice: /@reviewer is back\./,
  },
  "guest deleted": {
    steps: ["deleteGuest"],
    outcomes: ["host", "-", "-", "refused", "ok", "-"],
    hostSeesGuest: "none",
    guestSeesHost: "-",
    hostNotice: /@reviewer's session was deleted, so it left this chat\./,
  },
  "host ended": {
    steps: ["endHost"],
    // The user can still ask a guest from an ended host, and read its answers there.
    outcomes: ["ok", "ok", "refused", "-", "refused", "refused"],
    hostSeesGuest: "idle",
    guestSeesHost: "ended",
    guestNotice: /@coder ended\. Messages to it fail until you continue its session\./,
  },
  "host continued": {
    steps: ["endHost", "continueHost"],
    outcomes: ["ok", "ok", "ok", "ok", "refused", "refused"],
    hostSeesGuest: "idle",
    guestSeesHost: "idle",
    guestNotice: /@coder is back\./,
  },
  "host deleted": {
    steps: ["deleteHost"],
    outcomes: ["-", "refused", "refused", "-", "-", "ok"],
    hostSeesGuest: "-",
    guestSeesHost: "none",
    guestNotice: /@coder's session was deleted, so this session left its team chat\./,
  },
  "server restarted": {
    steps: ["restart"],
    outcomes: ["refused", "-", "-", "-", "refused", "refused"],
    hostSeesGuest: "ended",
    guestSeesHost: "ended",
  },
  "server restarted, both continued": {
    steps: ["restart", "continueHost", "continueGuest"],
    outcomes: ["ok", "ok", "ok", "ok", "refused", "refused"],
    hostSeesGuest: "idle",
    guestSeesHost: "idle",
    hostNotice: /@reviewer is back\./,
  },
  "guest deleted, server restarted": {
    steps: ["deleteGuest", "restart", "continueHost"],
    outcomes: ["host", "-", "-", "refused", "ok", "-"],
    hostSeesGuest: "none",
    guestSeesHost: "-",
  },
};

/** Run `body` with session logs in a temporary state directory. */
async function withStateDir(body: () => Promise<void>) {
  const prev = process.env.BOTDEPOT_STATE_DIR;
  const dir = mkdtempSync(path.join(os.tmpdir(), "botdepot-team-test-"));
  process.env.BOTDEPOT_STATE_DIR = dir;
  try {
    await body();
  } finally {
    if (prev === undefined) delete process.env.BOTDEPOT_STATE_DIR;
    else process.env.BOTDEPOT_STATE_DIR = prev;
    rmSync(dir, { recursive: true, force: true });
  }
}

async function teamAfter(steps: Step[]) {
  const t = await team();
  for (const step of steps) await t.steps[step]();
  return t;
}

describe("group chat lifecycle", () => {
  for (const [name, scenario] of Object.entries(scenarios)) {
    describe(name, () => {
      it("shows each side the other's state and says what changed", () =>
        withStateDir(async () => {
          const t = await teamAfter(scenario.steps);
          const host = t.session(HOST)?.info();
          const guest = t.session(GUEST)?.info();
          const seenGuest = host ? (host.guests?.[0]?.status ?? "none") : "-";
          const seenHost = guest ? (guest.hosts?.[0]?.status ?? "none") : "-";
          assert.equal(seenGuest, scenario.hostSeesGuest);
          assert.equal(seenHost, scenario.guestSeesHost);
          if (scenario.hostNotice) assert.match(t.notices(HOST).at(-1) ?? "", scenario.hostNotice);
          if (scenario.guestNotice) {
            assert.match(t.notices(GUEST).at(-1) ?? "", scenario.guestNotice);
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

describe("team context", () => {
  it("gives the host agent the @guest exchange it was not sent, on its next prompt", () =>
    withStateDir(async () => {
      const t = await team();
      const host = t.session(HOST) as Session;
      const idle = () => internals(host).handleTurnState("idle");

      await host.sendPrompt("@reviewer Check the backoff.");
      assert.equal(t.prompts(HOST).length, 0);
      assert.equal(t.prompts(GUEST).length, 1);
      t.guests.sendAgentMessage(GUEST, { to: "user", message: "Backoff never resets." });
      assert.equal(t.prompts(HOST).length, 0);

      // A slash command must reach the agent as typed.
      await host.sendPrompt("/usage");
      assert.equal(t.prompts(HOST).at(-1), "/usage");
      await idle();

      await host.sendPrompt("Fix what @reviewer found.");
      const prompt = t.prompts(HOST).at(-1) ?? "";
      const order = [
        '<botdepot-team-hello you="@coder">',
        '<botdepot-team-join member="@reviewer">\nTo post to @reviewer, call send_message(to="@reviewer"',
        `<botdepot-team-msg from="user" session_id="${HOST}" to="@reviewer">\nCheck the backoff.\n</botdepot-team-msg>`,
        `<botdepot-team-msg from="@reviewer" session_id="${GUEST}" to="user">\nBackoff never resets.\n</botdepot-team-msg>`,
        "Fix what @reviewer found.",
      ].map((part) => prompt.indexOf(part));
      assert.ok(
        order.every((pos, i) => pos >= 0 && (i === 0 || pos > order[i - 1])),
        prompt,
      );
      await idle();

      await host.sendPrompt("Thanks.");
      assert.equal(t.prompts(HOST).at(-1), "Thanks.");
      await idle();

      // A member who leaves after the intro is announced once, with the next prompt.
      await host.sendPrompt("/uninvite @reviewer");
      await host.sendPrompt("Carry on.");
      assert.equal(t.prompts(HOST).at(-1), '<botdepot-team-part member="@reviewer"/>\n\nCarry on.');
    }));
});
