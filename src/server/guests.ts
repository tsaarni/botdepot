/**
 * Team chats: guest links between sessions, session names (unique, fixed while in a team),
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
} from "../protocol/ws-ui.ts";
import type { TeamPost } from "../shared/team-frame.ts";
import { defaultConfig, type TeamChatLimits } from "./config.ts";
import { formatGuestUserPrompt } from "./prompt-references.ts";
import { sentMessageNote } from "./prompts.ts";
import { sessionName } from "./session-name.ts";
import { copyAttachment as defaultCopyAttachment, type SessionLogRecord } from "./store.ts";
import type { ToolResult } from "./tools.ts";

/** Names no session can have: `user` is the `send_message` recipient for the user. */
const RESERVED_NAMES = new Set(["user"]);

/** Minimal view of a session needed by `Guests`. */
export interface GuestSessionRef {
  id: string;
  title: string;
  agentName?: string;
  status: SessionStatus;
  artifacts: Map<string, ArtifactEntry>;
}

/** Narrow callbacks connecting `Guests` to the server and individual sessions. */
export interface GuestHostCallbacks {
  getSession(sessionId: string): GuestSessionRef | undefined;
  /** Every session the server holds, live or ended, for name uniqueness. */
  listSessions(): Iterable<GuestSessionRef>;
  appendLog(sessionId: string, record: SessionLogRecord): void;
  onLinksChanged(sessionId: string): void;
  /** Tell the agent of `sessionId`, with its next prompt, that `@name` joined or left its chat. */
  onMemberChanged(sessionId: string, name: string, change: "joined" | "left"): void;
  /** Show a guest's message that wakes the host agent in the host timeline. */
  deliverGuestMessage(
    hostSessionId: string,
    item: Extract<TimelineItem, { kind: "agent_message" }>,
  ): void;
  /**
   * Show a guest's note to the user in the host timeline without waking the host agent, and keep
   * `post` for the host agent's next prompt.
   */
  deliverGuestNote(
    hostSessionId: string,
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
    recordInTimeline?: boolean,
  ): void;
  dispatchUserPromptToGuest(
    guestSessionId: string,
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

/**
 * Parse leading `@name` mentions that match `linkedNames` from the start of `text`.
 * Stops at the first token that is not a linked guest mention.
 */
export function parseLeadingMentions(
  text: string,
  linkedNames: Iterable<string>,
): { names: string[]; rest: string } {
  const known = linkedNames instanceof Set ? linkedNames : new Set(linkedNames);
  if (known.size === 0) return { names: [], rest: text };

  const names: string[] = [];
  let pos = 0;
  while (pos < text.length) {
    while (pos < text.length && /\s/.test(text[pos])) pos++;
    if (text[pos] !== "@") break;
    const end = text.slice(pos).search(/\s/);
    const tokenEnd = end < 0 ? text.length : pos + end;
    const candidate = text.slice(pos + 1, tokenEnd);
    if (!known.has(candidate)) break;
    if (!names.includes(candidate)) names.push(candidate);
    pos = tokenEnd;
  }

  if (names.length === 0) return { names: [], rest: text };
  return { names, rest: text.slice(pos).replace(/^\s+/, "") };
}

export type InviteResult = { ok: true; guest: GuestSessionRef } | { ok: false; error: string };

/** The other session of the ended link, and whether this session left a host (else removed a guest). */
export type PartResult =
  | { ok: true; sessionId: string; left: boolean }
  | { ok: false; error: string };

/** Agent-waking posts and time one host chat may use between user prompts. */
interface Budget {
  posts: number;
  /** When the budget started, in ms since the epoch. */
  since: number;
  /** Whether the host timeline has been told the budget ran out. */
  noticed: boolean;
}

/** Coordinates flat 1-level guest invites, session names, cross-session routing, and team chat limits. */
export class Guests {
  private readonly callbacks: GuestHostCallbacks;
  private readonly limits: () => TeamChatLimits;
  private readonly now: () => number;
  private readonly copyAttachmentFn: (
    sourceSessionId: string,
    targetSessionId: string,
    id: string,
  ) => void;
  /** `hostSessionId -> guest session ids` */
  private readonly outgoing = new Map<string, Set<string>>();
  /** `guestSessionId -> host session ids` */
  private readonly incoming = new Map<string, Set<string>>();
  /** Team chat budget per host session, reset on any user prompt. */
  private readonly budgets = new Map<string, Budget>();
  /** Whether each linked session's agent was last up or down, to announce when that changes. */
  private readonly liveness = new Map<string, "up" | "down">();

  /** `limits` is read at each post, so changed settings apply at once. */
  constructor(
    callbacks: GuestHostCallbacks,
    options?: { limits?: () => TeamChatLimits; now?: () => number },
  ) {
    this.callbacks = callbacks;
    this.limits = options?.limits ?? (() => defaultConfig.teamChat.limits);
    this.now = options?.now ?? Date.now;
    this.copyAttachmentFn = callbacks.copyAttachment ?? defaultCopyAttachment;
  }

  /** Rebuild invite maps on startup from replayed session logs, skipping missing guest ids. */
  hydrate(sessions: Iterable<{ id: string; guests: Set<string> }>): void {
    const list = [...sessions];
    const knownIds = new Set(list.map((s) => s.id));
    for (const session of list) {
      for (const guestId of session.guests) {
        if (guestId === session.id || !knownIds.has(guestId)) continue;
        this.addLink(session.id, guestId);
      }
    }
    for (const id of [...this.outgoing.keys(), ...this.incoming.keys()]) {
      const status = this.callbacks.getSession(id)?.status;
      const live = status ? livenessOf(status) : undefined;
      if (live) this.liveness.set(id, live);
    }
  }

  /** The `@name` of `sessionId` without the `@`, from its current title. */
  nameOf(sessionId: string): string {
    const session = this.callbacks.getSession(sessionId);
    return session ? sessionName(session.title) : sessionId;
  }

  /** True while `sessionId` has guests or is a guest: its name must not change then. */
  inTeam(sessionId: string): boolean {
    return this.outgoing.has(sessionId) || this.incoming.has(sessionId);
  }

  /** The session already named like `title`, other than `sessionId`, if any. */
  nameTakenBy(sessionId: string, title: string): GuestSessionRef | undefined {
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
   * Track a session's status and tell the sessions linked to it when its agent goes down (ended,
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
    for (const linkedId of this.linkedIds(sessionId)) {
      this.callbacks.pushNotice?.(
        linkedId,
        live === "down" ? "warning" : "info",
        `@${name} ${change}`,
      );
    }
  }

  /** Link the session named `guestName` (with or without `@`) into `hostId` and log `guest_invite`. */
  invite(hostId: string, guestName: string): InviteResult {
    const wanted = guestName.trim().replace(/^@/, "");
    const guest = [...this.callbacks.listSessions()].find((s) => sessionName(s.title) === wanted);
    if (!guest) {
      return { ok: false, error: `No session @${wanted}. Pick one from the list.` };
    }
    if (guest.id === hostId) {
      return { ok: false, error: "A session cannot invite itself." };
    }
    if (this.outgoing.get(hostId)?.has(guest.id)) {
      return { ok: false, error: `@${sessionName(guest.title)} is already in this chat.` };
    }

    this.addLink(hostId, guest.id);
    this.callbacks.appendLog(hostId, {
      type: "guest_invite",
      guestSessionId: guest.id,
      ts: Date.now(),
    });
    this.callbacks.onLinksChanged(hostId);
    this.callbacks.onLinksChanged(guest.id);
    this.callbacks.onMemberChanged(hostId, this.nameOf(guest.id), "joined");
    this.callbacks.onMemberChanged(guest.id, this.nameOf(hostId), "joined");
    this.callbacks.pushNotice?.(
      guest.id,
      "info",
      `@${this.nameOf(hostId)} invited this session into its team chat as @${sessionName(guest.title)}.`,
    );
    // The host shows the guest's earlier diagrams and files right away.
    if (this.callbacks.emitArtifact) {
      for (const art of guest.artifacts.values()) this.callbacks.emitArtifact(guest.id, art);
    }
    return { ok: true, guest };
  }

  /**
   * End the link between `sessionId` and the linked session named `name` (with or without `@`):
   * a host removes its guest, a guest leaves its host's chat. Logs `guest_uninvite` on the host.
   */
  part(sessionId: string, name: string): PartResult {
    const wanted = name.trim().replace(/^@/, "");
    const byName = (id: string) => this.nameOf(id) === wanted;
    const guestId = this.guestIdsOf(sessionId).find(byName);
    const hostId = guestId ? sessionId : this.hostsOf(sessionId).find(byName);
    if (!hostId) return { ok: false, error: `No @${wanted} in this session's team chats.` };
    const leaving = guestId ?? sessionId;
    const other = guestId ?? hostId;

    this.removeLink(hostId, leaving);
    this.callbacks.appendLog(hostId, {
      type: "guest_uninvite",
      guestSessionId: leaving,
      ts: Date.now(),
    });
    this.callbacks.onLinksChanged(hostId);
    this.callbacks.onLinksChanged(leaving);
    // A session that also invited the other one stays linked through that invite.
    if (!this.canMessage(hostId, leaving)) {
      this.callbacks.onMemberChanged(hostId, this.nameOf(leaving), "left");
      this.callbacks.onMemberChanged(leaving, this.nameOf(hostId), "left");
    }
    this.callbacks.pushNotice?.(
      other,
      "info",
      guestId
        ? `@${this.nameOf(hostId)} removed this session from its team chat.`
        : `@${this.nameOf(leaving)} left this chat.`,
    );
    return { ok: true, sessionId: other, left: !guestId };
  }

  /** Clean up all links involving `deletedSessionId` and log `guest_uninvite` on affected hosts. */
  removeSession(deletedSessionId: string): void {
    const name = this.nameOf(deletedSessionId);
    for (const hostId of this.hostsOf(deletedSessionId)) {
      this.removeLink(hostId, deletedSessionId);
      this.callbacks.appendLog(hostId, {
        type: "guest_uninvite",
        guestSessionId: deletedSessionId,
        ts: Date.now(),
      });
      this.callbacks.pushNotice?.(
        hostId,
        "warning",
        `@${name}'s session was deleted, so it left this chat.`,
      );
      this.callbacks.onLinksChanged(hostId);
      this.callbacks.onMemberChanged(hostId, name, "left");
    }
    for (const guestId of this.guestIdsOf(deletedSessionId)) {
      this.removeLink(deletedSessionId, guestId);
      this.callbacks.pushNotice?.(
        guestId,
        "warning",
        `@${name}'s session was deleted, so this session left its team chat.`,
      );
      this.callbacks.onLinksChanged(guestId);
      this.callbacks.onMemberChanged(guestId, name, "left");
    }
    this.budgets.delete(deletedSessionId);
    this.liveness.delete(deletedSessionId);
  }

  /** Guests linked into `hostId`. */
  listGuests(hostId: string): TeamMember[] {
    return this.members(this.guestIdsOf(hostId));
  }

  /** Sessions that invited `guestId`. */
  listHosts(guestId: string): TeamMember[] {
    return this.members(this.hostsOf(guestId));
  }

  /** Names of the guests linked into `hostId`, for `@name` routing. */
  linkedNames(hostId: string): string[] {
    return this.guestIdsOf(hostId).map((id) => this.nameOf(id));
  }

  /** Guest session ids linked into `hostId`. */
  guestIdsOf(hostId: string): string[] {
    return [...(this.outgoing.get(hostId) ?? [])];
  }

  /** Host session ids that have invited `guestId`. */
  hostsOf(guestId: string): string[] {
    return [...(this.incoming.get(guestId) ?? [])];
  }

  /** The names (without `@`) of the sessions linked to `sessionId`, its guests first. */
  memberNamesOf(sessionId: string): string[] {
    return this.linkedIds(sessionId).map((id) => this.nameOf(id));
  }

  /** True when either session has invited the other. */
  canMessage(fromSessionId: string, targetSessionId: string): boolean {
    if (fromSessionId === targetSessionId) return false;
    return this.linkedIds(fromSessionId).includes(targetSessionId);
  }

  /**
   * Spend one agent-waking post from the host chat's budget. Returns the error for the posting
   * agent when a limit is reached, and then tells the host timeline once.
   */
  private spendPost(hostSessionId: string): string | undefined {
    const now = this.now();
    let budget = this.budgets.get(hostSessionId);
    if (!budget) {
      budget = { posts: 0, since: now, noticed: false };
      this.budgets.set(hostSessionId, budget);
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
      this.callbacks.pushNotice?.(
        hostSessionId,
        "warning",
        `Team chat paused: it reached ${reached} since your last prompt. Send a prompt to continue.`,
      );
    }
    return `Team limit reached: ${reached} since the user's last prompt. Check in with the user before continuing.`;
  }

  /**
   * Restart the team chat budget of `sessionId` if it hosts a chat, and of every host that invited
   * it. A host without a budget starts one at its first post.
   */
  resetBudgets(sessionId: string): void {
    const since = this.now();
    const hosts = this.outgoing.has(sessionId) ? [sessionId] : [];
    for (const hostId of [...hosts, ...this.hostsOf(sessionId)]) {
      this.budgets.set(hostId, { posts: 0, since, noticed: false });
    }
  }

  /** Look up an artifact belonging to another session (used for cross-session diagram element references). */
  getArtifact(sessionId: string, diagramId: string): ArtifactEntry | undefined {
    return this.callbacks.getSession(sessionId)?.artifacts.get(diagramId);
  }

  /** Dispatch a user's `@name` prompt from `hostSessionId` to one or more linked guests in parallel. */
  dispatchUserToGuest(
    hostSessionId: string,
    names: string[],
    body: string,
    attachments: PromptAttachment[] | undefined,
    references: PromptReference[] | undefined,
  ): { dispatched: number } {
    const host = this.callbacks.getSession(hostSessionId);
    if (!host) return { dispatched: 0 };
    this.resetBudgets(hostSessionId);

    const fromSession = { sessionId: host.id, title: host.title, name: this.nameOf(host.id) };

    let dispatched = 0;
    for (const name of names) {
      const guestId = this.guestIdsOf(hostSessionId).find((id) => this.nameOf(id) === name);
      const guest = guestId ? this.callbacks.getSession(guestId) : undefined;
      if (!guestId || !guest) continue;
      if (livenessOf(guest.status) !== "up") {
        this.callbacks.pushNotice?.(
          hostSessionId,
          "error",
          `@${name} ${unavailableReason(guest.status)}, so it did not get this prompt.`,
        );
        continue;
      }
      for (const att of attachments ?? []) this.copyAttachmentFn(hostSessionId, guestId, att.id);
      const promptText = formatGuestUserPrompt(
        host.id,
        `@${name}`,
        body,
        references,
        host.artifacts,
        (sid, diagramId) => this.getArtifact(sid, diagramId),
      );
      this.callbacks.dispatchUserPromptToGuest(
        guestId,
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

  private sendToUser(caller: GuestSessionRef, message: string, requested?: string): ToolResult {
    const hosts = this.hostsOf(caller.id);
    if (hosts.length === 0) {
      return {
        isError: true,
        text:
          this.guestIdsOf(caller.id).length > 0
            ? "No session invited this one, so there is no other user to post to. Answer your own user in your normal reply."
            : "This session is not in a team.",
      };
    }
    const hostId = requested
      ? hosts.find((id) => id === requested)
      : hosts.length === 1
        ? hosts[0]
        : undefined;
    if (!hostId) {
      const sessions = hosts.map((id) => `${id} (@${this.nameOf(id)})`).join(", ");
      return {
        isError: true,
        text: requested
          ? `Session "${requested}" did not invite this one. Sessions that did: ${sessions}.`
          : `Several sessions invited this one. Pass the session_id of the one whose user to post to: ${sessions}.`,
      };
    }
    const host = this.callbacks.getSession(hostId);
    if (!host) return { isError: true, text: `Session "${hostId}" is no longer available.` };

    const now = Date.now();
    const sender = `@${sessionName(caller.title)}`;
    this.callbacks.deliverGuestNote(
      hostId,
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
    this.recordSent(caller, `you in @${sessionName(host.title)}`, message);
    return {
      text: `Sent message to the user of @${sessionName(host.title)}'s session. ${sentMessageNote()}`,
    };
  }

  private sendToAgent(
    caller: GuestSessionRef,
    to: string,
    message: string,
    requested?: string,
  ): ToolResult {
    const wanted = to.replace(/^@/, "");
    const linked = this.linkedIds(caller.id);
    const targetId = linked.find((id) => this.nameOf(id) === wanted);
    if (!targetId) {
      const names = linked.map((id) => `@${this.nameOf(id)}`).join(", ") || "none";
      return { isError: true, text: `No linked agent @${wanted}. Linked: ${names}.` };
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

    const toHost = this.hostsOf(caller.id).includes(targetId);
    const hostId = toHost ? targetId : caller.id;
    const limitError = this.spendPost(hostId);
    if (limitError) return { isError: true, text: limitError };

    const sender = {
      name: `@${sessionName(caller.title)}`,
      sessionId: caller.id,
      ...(caller.agentName ? { agentName: caller.agentName } : {}),
    };
    if (toHost) {
      // The host timeline shows the guest's message, which opens the host agent's turn.
      const now = Date.now();
      this.callbacks.deliverGuestMessage(hostId, {
        kind: "agent_message",
        id: randomUUID(),
        text: message,
        timestamp: now,
        completedAt: now,
        from: this.from(caller, targetName),
      });
      this.callbacks.wakeAgent(targetId, sender, message, false);
    } else {
      this.callbacks.wakeAgent(targetId, sender, message, true);
    }
    this.recordSent(caller, targetName, message);
    return { text: `Sent message to ${targetName}. ${sentMessageNote()}` };
  }

  private from(caller: GuestSessionRef, to: string) {
    return {
      sessionId: caller.id,
      name: `@${sessionName(caller.title)}`,
      ...(caller.agentName ? { agentName: caller.agentName } : {}),
      to,
    };
  }

  private recordSent(caller: GuestSessionRef, to: string, message: string): void {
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

  /** Every session `sessionId` can message: its guests and the sessions that invited it. */
  private linkedIds(sessionId: string): string[] {
    return [...new Set([...this.guestIdsOf(sessionId), ...this.hostsOf(sessionId)])];
  }

  private members(ids: string[]): TeamMember[] {
    return ids.flatMap((id) => {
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

  private addLink(hostId: string, guestId: string): void {
    const guests = this.outgoing.get(hostId) ?? new Set();
    guests.add(guestId);
    this.outgoing.set(hostId, guests);
    const hosts = this.incoming.get(guestId) ?? new Set();
    hosts.add(hostId);
    this.incoming.set(guestId, hosts);
  }

  private removeLink(hostId: string, guestId: string): void {
    const guests = this.outgoing.get(hostId);
    guests?.delete(guestId);
    if (guests?.size === 0) {
      this.outgoing.delete(hostId);
      this.budgets.delete(hostId);
    }
    const hosts = this.incoming.get(guestId);
    hosts?.delete(hostId);
    if (hosts?.size === 0) this.incoming.delete(guestId);
  }
}

/** Whether a status means the agent can take prompts (`up`), cannot (`down`), or is in passing. */
function livenessOf(status: SessionStatus): "up" | "down" | undefined {
  if (status === "ended" || status === "error") return "down";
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
