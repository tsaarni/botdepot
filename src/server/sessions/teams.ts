/**
 * Teams: which sessions are in a team together, session names (unique, fixed while in a team),
 * `@name` user dispatch, `send_message` routing, liveness notices, and team chat limits.
 */

import { randomUUID } from "node:crypto";
import type {
  ArtifactEntry,
  NoticeSeverity,
  PromptAttachment,
  PromptOrigin,
  PromptReference,
  SessionStatus,
  TeamMember,
  TimelineItem,
} from "../../protocol/ws-ui.ts";
import { isStopped } from "../../shared/session-status.ts";
import type { TeamPost } from "../../shared/team-frame.ts";
import { defaultConfig, type TeamChatLimits } from "../base/config.ts";
import { copyAttachment as defaultCopyAttachment } from "../base/session-files.ts";
import { sessionName } from "../conversation/session-name.ts";
import type { TeamMembership } from "../conversation/session-replay.ts";
import { formatTeamUserPrompt } from "../prompts/prompt-references.ts";
import { sentMessageNote } from "../prompts/prompts.ts";
import type { ToolResult } from "./tools.ts";

/** Names no session can have: `user` is the `send_message` recipient for the user. */
const RESERVED_NAMES = new Set(["user"]);

/** Minimal view of a session needed by `Teams`. */
export interface TeamSessionRef {
  id: string;
  title: string;
  agentName?: string;
  status: SessionStatus;
  artifacts: ReadonlyMap<string, ArtifactEntry>;
  /** Unset without a team. */
  team?: TeamMembership;
}

/** Narrow callbacks connecting `Teams` to the server and individual sessions. */
export interface TeamCallbacks {
  getSession(sessionId: string): TeamSessionRef | undefined;
  /** Every session the server holds, live or ended, for name uniqueness. */
  listSessions(): Iterable<TeamSessionRef>;
  /** Keep and log the team of `sessionId`; `undefined` when it left. */
  setTeam(sessionId: string, team: TeamMembership | undefined): void;
  /** The team of `sessionId` changed, so its info did. */
  onTeamChanged(sessionId: string): void;
  /** Tell the agent of `sessionId`, with its next prompt, that `@name` joined or left its team. */
  onMemberChanged(sessionId: string, name: string, change: "joined" | "left"): void;
  /**
   * Show a teammate's note to the user of `sessionId` in its timeline without waking its agent, and
   * keep `post` for that agent's next prompt.
   */
  deliverNote(
    sessionId: string,
    item: Extract<TimelineItem, { kind: "agent_message" }>,
    post: TeamPost,
  ): void;
  /** Show a message the sender's agent sent in the sender's own timeline. */
  recordSentMessage(
    senderSessionId: string,
    item: Extract<TimelineItem, { kind: "agent_message" }>,
  ): void;
  wakeAgent(
    targetSessionId: string,
    from: { name: string; sessionId: string; agentName?: string },
    message: string,
  ): void;
  deliverUserPrompt(
    targetSessionId: string,
    fromSession: PromptOrigin,
    displayText: string,
    promptText: string,
    attachments: PromptAttachment[] | undefined,
    references: PromptReference[] | undefined,
  ): void;
  pushNotice?: (sessionId: string, severity: NoticeSeverity, message: string) => void;
  emitArtifact?: (sessionId: string, artifact: ArtifactEntry) => void;
  copyAttachment?: (sourceSessionId: string, targetSessionId: string, id: string) => void;
}

/** Why a change to a team was refused; what it did shows as notices in each session it concerns. */
type TeamResult = { ok: true } | { ok: false; error: string };

/** Agent-waking posts and time one team may use between user prompts. */
interface Budget {
  posts: number;
  /** When the budget started, in ms since the epoch. */
  since: number;
  /** Whether the members have been told the budget ran out. */
  noticed: boolean;
}

/**
 * Coordinates teams, session names, cross-session routing, and team chat limits. A session is in at
 * most one team, all members are equal and reach each other, and a team has at least two. Each
 * session keeps its own membership, so a team is the sessions that name it.
 */
export class Teams {
  private readonly callbacks: TeamCallbacks;
  private readonly limits: () => TeamChatLimits;
  private readonly now: () => number;
  private readonly copyAttachmentFn: (
    sourceSessionId: string,
    targetSessionId: string,
    id: string,
  ) => void;
  /** Team chat budget per team id, reset on any user prompt to a member. */
  private readonly budgets = new Map<string, Budget>();
  /** Whether each member's agent was last up or down, to announce when that changes. */
  private readonly liveness = new Map<string, "up" | "down">();

  /** `limits` is read at each post, so changed settings apply at once. */
  constructor(
    callbacks: TeamCallbacks,
    options?: { limits?: () => TeamChatLimits; now?: () => number },
  ) {
    this.callbacks = callbacks;
    this.limits = options?.limits ?? (() => defaultConfig.teamChat.limits);
    this.now = options?.now ?? Date.now;
    this.copyAttachmentFn = callbacks.copyAttachment ?? defaultCopyAttachment;
  }

  /** Take up the teams of the sessions loaded on startup. A team with one session left ends. */
  restore(): void {
    for (const { id, status, team } of [...this.callbacks.listSessions()]) {
      if (!team) continue;
      if (this.membersOf(team.id).length < 2) {
        this.callbacks.setTeam(id, undefined);
        continue;
      }
      const live = livenessOf(status);
      if (live) this.liveness.set(id, live);
    }
  }

  /** The `@name` of `sessionId` without the `@`, from its current title. */
  nameOf(sessionId: string): string {
    const session = this.callbacks.getSession(sessionId);
    return session ? sessionName(session.title) : sessionId;
  }

  /** True while `sessionId` is in a team: its name must not change then. */
  inTeam(sessionId: string): boolean {
    return this.teamIdOf(sessionId) !== undefined;
  }

  /** The session already named like `title`, other than `sessionId`, if any. */
  nameTakenBy(sessionId: string, title: string): TeamSessionRef | undefined {
    const name = sessionName(title);
    for (const s of this.callbacks.listSessions()) {
      if (s.id !== sessionId && sessionName(s.title) === name) return s;
    }
    return undefined;
  }

  /**
   * `title`, or with " 2", " 3", … appended, the first whose name no session other than
   * `sessionId` has and that is not reserved.
   */
  uniqueTitle(sessionId: string, title: string): string {
    const taken = new Set(
      [...this.callbacks.listSessions()]
        .filter((s) => s.id !== sessionId)
        .map((s) => sessionName(s.title)),
    );
    const free = (t: string) => !taken.has(sessionName(t)) && !RESERVED_NAMES.has(sessionName(t));
    if (free(title)) return title;
    for (let n = 2; ; n++) {
      if (free(`${title} ${n}`)) return `${title} ${n}`;
    }
  }

  /**
   * Track a session's status and tell its teammates when its agent goes down (ended,
   * error) or comes back. Connecting and reconnecting are passing states and say nothing.
   */
  noteStatus(sessionId: string, status: SessionStatus): void {
    const live = livenessOf(status);
    if (!live) return;
    const previous = this.liveness.get(sessionId);
    this.liveness.set(sessionId, live);
    if (!previous || previous === live) return;
    const name = this.nameOf(sessionId);
    const change =
      live === "up"
        ? "is back."
        : `${status === "error" ? "failed" : "ended"}. Messages to it fail until you continue its session.`;
    for (const memberId of this.teammateIds(sessionId)) {
      this.callbacks.pushNotice?.(
        memberId,
        live === "down" ? "warning" : "info",
        `@${name} ${change}`,
      );
    }
  }

  /** The session named `name` (with or without `@`), if any. */
  findByName(name: string): TeamSessionRef | undefined {
    const wanted = name.trim().replace(/^@/, "");
    return [...this.callbacks.listSessions()].find((s) => sessionName(s.title) === wanted);
  }

  /**
   * Put `sessionId` and `memberId` in one team. A session without a team joins the other's team;
   * when both have one, `memberId` moves to the team of `sessionId`. The agent of `memberId` must
   * not have ended.
   */
  add(sessionId: string, memberId: string): TeamResult {
    const member = this.callbacks.getSession(memberId);
    if (!member) return { ok: false, error: "That session no longer exists." };
    if (sessionId === memberId) return { ok: false, error: "A session cannot add itself." };
    const name = this.nameOf(sessionId);
    const memberName = this.nameOf(memberId);
    const own = this.teamIdOf(sessionId);
    const other = member.team?.id;
    if (own && own === other) {
      return { ok: false, error: `@${memberName} is already in this team.` };
    }
    if (isStopped(member.status)) {
      return { ok: false, error: `@${memberName} ${unavailableReason(member.status)}.` };
    }

    const agent = member.agentName ? ` (${member.agentName})` : "";
    if (!own && other) {
      const mates = this.membersOf(other).map((id) => `@${this.nameOf(id)}`);
      this.join(sessionId, other);
      this.callbacks.pushNotice?.(
        sessionId,
        "info",
        `Joined the team of ${mates.join(", ")}. ${howToAsk(memberName)}`,
      );
      return { ok: true };
    }
    if (other) this.leave(memberId, "info", `@${memberName} moved to another team.`);
    const teamId = own ?? randomUUID();
    if (!own) this.enter(sessionId, teamId);
    this.join(memberId, teamId, sessionId);
    this.callbacks.pushNotice?.(
      sessionId,
      "info",
      `Added @${memberName}${agent} to the team. ${howToAsk(memberName)}`,
    );
    this.callbacks.pushNotice?.(
      memberId,
      "info",
      `@${name} added this session to its team as @${memberName}.`,
    );
    return { ok: true };
  }

  /** Take `memberId` out of the team of `sessionId`, which may be the same session leaving it. */
  remove(sessionId: string, memberId: string): TeamResult {
    const teamId = this.teamIdOf(sessionId);
    if (!teamId) return { ok: false, error: "This session is not in a team." };
    const memberName = this.nameOf(memberId);
    if (this.teamIdOf(memberId) !== teamId) {
      return { ok: false, error: `@${memberName} is not in this team.` };
    }
    if (sessionId === memberId) {
      this.leave(memberId, "info", `@${memberName} left the team.`);
      this.callbacks.pushNotice?.(sessionId, "info", "Left the team.");
      return { ok: true };
    }
    const name = this.nameOf(sessionId);
    this.leave(memberId, "info", `@${name} removed @${memberName} from the team.`, sessionId);
    this.callbacks.pushNotice?.(sessionId, "info", `Removed @${memberName} from the team.`);
    this.callbacks.pushNotice?.(memberId, "info", `@${name} removed this session from the team.`);
    return { ok: true };
  }

  /** Forget a session that is being deleted, and tell its teammates. */
  removeSession(deletedSessionId: string): void {
    if (this.inTeam(deletedSessionId)) {
      const name = this.nameOf(deletedSessionId);
      this.leave(
        deletedSessionId,
        "warning",
        `@${name}'s session was deleted, so it left the team.`,
      );
    }
    this.liveness.delete(deletedSessionId);
  }

  /** The other members of the team of `sessionId`; empty without a team. */
  teammates(sessionId: string): TeamMember[] {
    return this.teammateIds(sessionId).flatMap((id) => {
      const s = this.callbacks.getSession(id);
      if (!s) return [];
      return [
        {
          sessionId: s.id,
          name: sessionName(s.title),
          title: s.title,
          ...(s.agentName ? { agentName: s.agentName } : {}),
          status: s.status,
        },
      ];
    });
  }

  /** The ids of the sessions `sessionId` can message: the other members of its team. */
  teammateIds(sessionId: string): string[] {
    const teamId = this.teamIdOf(sessionId);
    return teamId ? this.membersOf(teamId).filter((id) => id !== sessionId) : [];
  }

  /** The names (without `@`) of the other members of the team of `sessionId`. */
  teammateNames(sessionId: string): string[] {
    return this.teammateIds(sessionId).map((id) => this.nameOf(id));
  }

  /**
   * Spend one agent-waking post from the budget of team `teamId`. Returns the error for the posting
   * agent when a limit is reached, and then tells each member's timeline once.
   */
  private spendPost(teamId: string): string | undefined {
    const now = this.now();
    let budget = this.budgets.get(teamId);
    if (!budget) {
      budget = { posts: 0, since: now, noticed: false };
      this.budgets.set(teamId, budget);
    }
    const { posts, minutes } = this.limits();
    const reached =
      posts > 0 && budget.posts >= posts
        ? plural(posts, "agent post")
        : minutes > 0 && now - budget.since >= minutes * 60_000
          ? plural(minutes, "minute")
          : undefined;
    if (!reached) {
      budget.posts += 1;
      // Limits raised in settings reopen the chat, so a later trip is announced again.
      budget.noticed = false;
      return undefined;
    }
    if (!budget.noticed) {
      budget.noticed = true;
      for (const id of this.membersOf(teamId)) {
        this.callbacks.pushNotice?.(
          id,
          "warning",
          `Team chat paused: it reached ${reached} since your last prompt. Send a prompt to any member to continue.`,
        );
      }
    }
    return `Team limit reached: ${reached} since the user's last prompt. Check in with the user before continuing.`;
  }

  /** Restart the budget of the team of `sessionId`, whose user sent a prompt. */
  resetBudget(sessionId: string): void {
    const teamId = this.teamIdOf(sessionId);
    if (teamId) this.budgets.set(teamId, { posts: 0, since: this.now(), noticed: false });
  }

  /** Look up an artifact belonging to another session (used for cross-session diagram element references). */
  getArtifact(sessionId: string, diagramId: string): ArtifactEntry | undefined {
    return this.callbacks.getSession(sessionId)?.artifacts.get(diagramId);
  }

  /**
   * Send the user's `@name` prompt from `fromSessionId` to each named teammate. A target
   * that is not running is skipped with a notice in the sender.
   */
  dispatchUserPrompt(
    fromSessionId: string,
    names: string[],
    body: string,
    attachments: PromptAttachment[] | undefined,
    references: PromptReference[] | undefined,
  ): { dispatched: number } {
    const from = this.callbacks.getSession(fromSessionId);
    if (!from) return { dispatched: 0 };
    this.resetBudget(fromSessionId);

    const fromSession = { sessionId: from.id, title: from.title, name: this.nameOf(from.id) };

    let dispatched = 0;
    for (const name of names) {
      const targetId = this.teammateIds(fromSessionId).find((id) => this.nameOf(id) === name);
      const target = targetId ? this.callbacks.getSession(targetId) : undefined;
      if (!targetId || !target) continue;
      if (livenessOf(target.status) !== "up") {
        this.callbacks.pushNotice?.(
          fromSessionId,
          "error",
          `@${name} ${unavailableReason(target.status)}, so it did not get this prompt.`,
        );
        continue;
      }
      for (const att of attachments ?? []) this.copyAttachmentFn(fromSessionId, targetId, att.id);
      const promptText = formatTeamUserPrompt(
        from.id,
        `@${name}`,
        body,
        references,
        from.artifacts,
        (sid, diagramId) => this.getArtifact(sid, diagramId),
      );
      this.callbacks.deliverUserPrompt(
        targetId,
        fromSession,
        body,
        promptText,
        attachments,
        references,
      );
      dispatched++;
    }
    return { dispatched };
  }

  /** Handle an agent's `send_message(to, message, session_id?)` tool call. */
  sendAgentMessage(
    callerSessionId: string,
    input: { to: string; message: string; session_id?: string },
  ): ToolResult {
    const caller = this.callbacks.getSession(callerSessionId);
    if (!caller) return { isError: true, text: "Missing or unknown BotDepot session." };
    const to = input.to.trim();
    if (!input.message.trim()) return { isError: true, text: "Message cannot be empty." };
    const sessionId = input.session_id?.trim() || undefined;
    if (to === "user") return this.sendToUser(caller, input.message, sessionId);
    return this.sendToAgent(caller, to, input.message, sessionId);
  }

  private sendToUser(caller: TeamSessionRef, message: string, requested?: string): ToolResult {
    const mates = this.teammateIds(caller.id);
    if (mates.length === 0) return { isError: true, text: "This session is not in a team." };
    const target = mates.includes(requested ?? "")
      ? this.callbacks.getSession(requested ?? "")
      : undefined;
    if (!target) {
      const sessions = mates.map((id) => `${id} (@${this.nameOf(id)})`).join(", ");
      const own = "Answer your own user in your normal reply.";
      return {
        isError: true,
        text:
          requested && requested !== caller.id
            ? `Session "${requested}" is not in this team. Teammates: ${sessions}.`
            : `${own} To post to a teammate's user, pass the session_id of that session: ${sessions}.`,
      };
    }

    const now = Date.now();
    const sender = `@${sessionName(caller.title)}`;
    this.callbacks.deliverNote(
      target.id,
      {
        kind: "agent_message",
        id: randomUUID(),
        text: message,
        timestamp: now,
        completedAt: now,
        from: this.from(caller, "you"),
      },
      { from: sender, sessionId: caller.id, to: "user", body: message },
    );
    this.recordSent(caller, `you in @${sessionName(target.title)}`, message);
    return {
      text: `Sent message to the user of @${sessionName(target.title)}'s session. ${sentMessageNote()}`,
    };
  }

  private sendToAgent(
    caller: TeamSessionRef,
    to: string,
    message: string,
    requested?: string,
  ): ToolResult {
    const wanted = to.replace(/^@/, "");
    const mates = this.teammateIds(caller.id);
    const targetId = mates.find((id) => this.nameOf(id) === wanted);
    if (!targetId) {
      const names = mates.map((id) => `@${this.nameOf(id)}`).join(", ") || "none";
      return { isError: true, text: `No teammate @${wanted}. Teammates: ${names}.` };
    }
    // An @name already names one session, so a session_id beside it must be that session's.
    if (requested && requested !== targetId) {
      return {
        isError: true,
        text: `Session "${requested}" is not @${wanted}'s session.`,
      };
    }
    const target = this.callbacks.getSession(targetId);
    if (!target) return { isError: true, text: `Session "${targetId}" is no longer available.` };
    const targetName = `@${sessionName(target.title)}`;
    if (livenessOf(target.status) !== "up") {
      return {
        isError: true,
        text: `${targetName} ${unavailableReason(target.status)}, so the message was not sent. Tell the user.`,
      };
    }

    const teamId = this.teamIdOf(caller.id);
    const limitError = teamId && this.spendPost(teamId);
    if (limitError) return { isError: true, text: limitError };

    const sender = {
      name: `@${sessionName(caller.title)}`,
      sessionId: caller.id,
      ...(caller.agentName ? { agentName: caller.agentName } : {}),
    };
    this.callbacks.wakeAgent(targetId, sender, message);
    this.recordSent(caller, targetName, message);
    return { text: `Sent message to ${targetName}. ${sentMessageNote()}` };
  }

  private from(caller: TeamSessionRef, to: string) {
    return {
      sessionId: caller.id,
      name: `@${sessionName(caller.title)}`,
      ...(caller.agentName ? { agentName: caller.agentName } : {}),
      to,
    };
  }

  private recordSent(caller: TeamSessionRef, to: string, message: string): void {
    const now = Date.now();
    this.callbacks.recordSentMessage(caller.id, {
      kind: "agent_message",
      id: randomUUID(),
      text: message,
      timestamp: now,
      completedAt: now,
      from: this.from(caller, to),
    });
  }

  private teamIdOf(sessionId: string): string | undefined {
    return this.callbacks.getSession(sessionId)?.team?.id;
  }

  /** The ids of the sessions in team `teamId`, in the order they joined. */
  private membersOf(teamId: string): string[] {
    return this.membershipsOf(teamId).map((m) => m.sessionId);
  }

  private membershipsOf(teamId: string): Array<{ sessionId: string; joinedAt: number }> {
    return [...this.callbacks.listSessions()]
      .flatMap(({ id, team }) =>
        team?.id === teamId ? [{ sessionId: id, joinedAt: team.joinedAt }] : [],
      )
      .sort((a, b) => a.joinedAt - b.joinedAt);
  }

  /**
   * Add `sessionId` to team `teamId` and tell the members and their agents. The notice skips
   * `actorId`, who added it and gets one of its own.
   */
  private join(sessionId: string, teamId: string, actorId?: string): void {
    this.enter(sessionId, teamId);
    const name = this.nameOf(sessionId);
    const mates = this.teammateIds(sessionId);
    for (const id of mates) {
      this.callbacks.onMemberChanged(id, name, "joined");
      this.callbacks.onMemberChanged(sessionId, this.nameOf(id), "joined");
      if (id !== actorId) this.callbacks.pushNotice?.(id, "info", `@${name} joined the team.`);
    }
    for (const id of [sessionId, ...mates]) {
      this.callbacks.onTeamChanged(id);
      // The members show each other's earlier diagrams and files right away.
      for (const art of this.callbacks.getSession(id)?.artifacts.values() ?? []) {
        this.callbacks.emitArtifact?.(id, art);
      }
    }
  }

  /**
   * Take `sessionId` out of its team and tell the other members `notice`, but for `actorId`. A
   * member left alone leaves too, which ends the team.
   */
  private leave(
    sessionId: string,
    severity: NoticeSeverity,
    notice: string,
    actorId?: string,
  ): void {
    const name = this.nameOf(sessionId);
    const teamId = this.teamIdOf(sessionId);
    const mates = this.teammateIds(sessionId);
    this.callbacks.setTeam(sessionId, undefined);
    if (mates.length === 1) {
      this.callbacks.setTeam(mates[0], undefined);
      if (teamId) this.budgets.delete(teamId);
    }
    for (const id of mates) {
      this.callbacks.onMemberChanged(id, name, "left");
      this.callbacks.onMemberChanged(sessionId, this.nameOf(id), "left");
      if (id !== actorId) this.callbacks.pushNotice?.(id, severity, notice);
    }
    for (const id of [sessionId, ...mates]) this.callbacks.onTeamChanged(id);
  }

  /** Make `sessionId` the last member of team `teamId`. */
  private enter(sessionId: string, teamId: string): void {
    // Later than the last member's time, which can be this same millisecond, so the order holds.
    const last = this.membershipsOf(teamId).at(-1)?.joinedAt ?? 0;
    this.callbacks.setTeam(sessionId, { id: teamId, joinedAt: Math.max(this.now(), last + 1) });
  }
}

/** How the user reaches a new teammate, for the notice about it. */
function howToAsk(name: string): string {
  return `Plain messages go to this session's agent; start with @${name} to ask that one. Names stay fixed while in a team.`;
}

/** Whether a status means the agent can take prompts (`up`), cannot (`down`), or is in passing. */
function livenessOf(status: SessionStatus): "up" | "down" | undefined {
  if (isStopped(status)) return "down";
  if (status === "connecting" || status === "disconnected") return undefined;
  return "up";
}

/** Why a session's agent cannot take a prompt now, and what brings it back. */
function unavailableReason(status: SessionStatus): string {
  if (status === "connecting" || status === "disconnected") {
    return "is reconnecting; try again once it is back";
  }
  return `has ${status === "error" ? "failed" : "ended"}; continue its session to reach it`;
}

/** `count` with `noun`, plural unless it is 1. */
function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
