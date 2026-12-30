/** Pure view-layer grouping of flat ACP timeline items into conversational turns with foldable steps. */
import type { AgentMessageFrom, TimelineItem, ToolCallState } from "../protocol/ws-ui.ts";

export interface TurnStats {
  toolCount: number;
  failedToolCount: number;
  thoughtCount: number;
  startTs?: number;
  endTs?: number;
  /**
   * When the agent began the work this turn is part of: `startTs`, except for a turn opened by a
   * prompt steered into a running turn, which keeps the running turn's start. Live clocks count
   * from it, so steering does not reset them.
   */
  workStartTs?: number;
  /** Human-readable label of the currently active or most recent step. */
  activeLabel?: string;
  /** Target file, command, or search query for an active tool call, when not already in the label. */
  activeSubject?: ToolSubject;
}

type AgentMessageItem = Extract<TimelineItem, { kind: "agent_message" }>;
type NoticeItem = Extract<TimelineItem, { kind: "notice" }>;

export interface Turn {
  id: string;
  userMessage?: Extract<TimelineItem, { kind: "user_message" }>;
  /** A message from another session's agent that woke this session's agent and opens the turn. */
  incoming?: AgentMessageItem;
  /** Work the agent did on its own after a turn ended, without a prompt. */
  background?: true;
  /** Messages this session's agent sent to another session during the turn, also kept in `steps`. */
  sent: AgentMessageItem[];
  /**
   * Thoughts, tool calls, intermediate narration, sent messages, and notices before the final
   * reply, in order.
   */
  steps: TimelineItem[];
  /** The trailing assistant reply after the last tool call, shown prominently outside the fold. */
  finalMessage?: Extract<TimelineItem, { kind: "agent_message" }>;
  /**
   * Notices (info, warning, error) after everything else in a settled turn, shown after its reply.
   * Earlier notices, and every notice of the active turn, stay in `steps`.
   */
  notices: NoticeItem[];
  isActive: boolean;
  stats: TurnStats;
}

export type ToolCallTimelineItem = Extract<TimelineItem, { kind: "tool_call" }>;

export type StepGroup =
  | { kind: "item"; item: TimelineItem }
  | { kind: "tool_group"; id: string; items: ToolCallTimelineItem[] };

const GROUPABLE_TOOL_KINDS = new Set(["read", "search"]);

function isGroupableToolCall(item: TimelineItem): item is ToolCallTimelineItem {
  return (
    item.kind === "tool_call" &&
    typeof item.toolCall.kind === "string" &&
    GROUPABLE_TOOL_KINDS.has(item.toolCall.kind)
  );
}

/**
 * Collapse runs of 2+ consecutive `read`/`search` tool calls into a single foldable group.
 * Single isolated read/search calls and all other tool kinds stay ungrouped.
 */
export function groupStepEntries(steps: TimelineItem[]): StepGroup[] {
  const result: StepGroup[] = [];
  let run: ToolCallTimelineItem[] = [];

  const flushRun = () => {
    if (run.length === 1) {
      result.push({ kind: "item", item: run[0] });
    } else if (run.length > 1) {
      result.push({ kind: "tool_group", id: `group-${run[0].id}`, items: run });
    }
    run = [];
  };

  for (const item of steps) {
    if (isGroupableToolCall(item)) {
      run.push(item);
    } else {
      flushRun();
      result.push({ kind: "item", item });
    }
  }
  flushRun();
  return result;
}

export type StepText = Extract<TimelineItem, { kind: "agent_thought" | "agent_message" }>;

/** A thought or narration shown unfolded, followed by the tool calls the agent made after it. */
export interface StepSegment {
  id: string;
  /** Missing when tool calls come before any text in the turn, and on a `sent` or `notice` segment. */
  lead?: StepText;
  /** A message the agent sent to another session; such a segment holds no tool calls. */
  sent?: AgentMessageItem;
  /** A notice in the middle of the turn; such a segment holds no tool calls. */
  notice?: NoticeItem;
  tools: ToolCallTimelineItem[];
}

/**
 * Split a turn's steps at each thought, narration, sent message (one of `sent`), or notice, so
 * the timeline shows what the agent said, thought, or sent, and folds only the tool calls that
 * followed it.
 */
export function segmentSteps(
  steps: TimelineItem[],
  sent: readonly AgentMessageItem[],
): StepSegment[] {
  const segments: StepSegment[] = [];
  for (const item of steps) {
    if (item.kind === "agent_message" && sent.includes(item)) {
      segments.push({ id: item.id, sent: item, tools: [] });
    } else if (item.kind === "notice") {
      segments.push({ id: item.id, notice: item, tools: [] });
    } else if (item.kind === "agent_thought" || item.kind === "agent_message") {
      if (!item.text.trim()) continue;
      segments.push({ id: item.id, lead: item, tools: [] });
    } else if (item.kind === "tool_call") {
      let current = segments[segments.length - 1];
      if (!current || current.sent || current.notice) {
        current = { id: `tools-${item.id}`, tools: [] };
        segments.push(current);
      }
      current.tools.push(item);
    }
  }
  return segments;
}

/** Past-tense phrase per tool kind, counting distinct files where the call names them. */
const TOOL_KIND_PHRASES: Record<string, { one: string; many: string; byFile: boolean }> = {
  edit: { one: "edited 1 file", many: "edited # files", byFile: true },
  delete: { one: "deleted 1 file", many: "deleted # files", byFile: true },
  move: { one: "moved 1 file", many: "moved # files", byFile: true },
  read: { one: "read 1 file", many: "read # files", byFile: true },
  search: { one: "searched once", many: "searched # times", byFile: false },
  execute: { one: "ran 1 command", many: "ran # commands", byFile: false },
  fetch: { one: "fetched 1 page", many: "fetched # pages", byFile: false },
};
const OTHER_TOOL_PHRASE = { one: "used 1 tool", many: "used # tools", byFile: false };

/** What a run of tool calls did, as in "Edited 2 files, ran 1 command", in order of first use. */
export function summarizeToolCalls(tools: ToolCallTimelineItem[]): string {
  return capitalize(toolCallPhrases(tools).join(", "));
}

/** What a turn's folded steps hold, as in "2 thoughts, edited 1 file", or "Worked" when empty. */
export function summarizeSteps(steps: TimelineItem[]): string {
  const thoughts = steps.filter((s) => s.kind === "agent_thought" && s.text.trim()).length;
  const tools = steps.filter((s): s is ToolCallTimelineItem => s.kind === "tool_call");
  const parts = toolCallPhrases(tools);
  if (thoughts > 0) parts.unshift(thoughts === 1 ? "1 thought" : `${thoughts} thoughts`);
  return parts.length > 0 ? capitalize(parts.join(", ")) : "Worked";
}

export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function toolCallPhrases(tools: ToolCallTimelineItem[]): string[] {
  const counts = new Map<
    (typeof TOOL_KIND_PHRASES)[string],
    { calls: number; files: Set<string> }
  >();
  for (const { toolCall } of tools) {
    const phrase = TOOL_KIND_PHRASES[toolCall.kind ?? ""] ?? OTHER_TOOL_PHRASE;
    let entry = counts.get(phrase);
    if (!entry) {
      entry = { calls: 0, files: new Set() };
      counts.set(phrase, entry);
    }
    entry.calls += 1;
    for (const loc of toolCall.locations ?? []) entry.files.add(loc.path);
  }
  const parts: string[] = [];
  for (const [phrase, { calls, files }] of counts) {
    const n = phrase.byFile && files.size > 0 ? files.size : calls;
    parts.push(n === 1 ? phrase.one : phrase.many.replace("#", String(n)));
  }
  return parts;
}

/** Time from the first tool call's start to the last one's end, if the agent reported both. */
export function toolCallsElapsedMs(tools: ToolCallTimelineItem[]): number | undefined {
  let start: number | undefined;
  let end: number | undefined;
  for (const { toolCall } of tools) {
    if (toolCall.startedAt !== undefined && (start === undefined || toolCall.startedAt < start)) {
      start = toolCall.startedAt;
    }
    if (toolCall.completedAt !== undefined && (end === undefined || toolCall.completedAt > end)) {
      end = toolCall.completedAt;
    }
  }
  return start !== undefined && end !== undefined && end > start ? end - start : undefined;
}

/** Build a compact summary label for a grouped run of `read`/`search` tool calls. */
export function formatToolGroupSummary(items: ToolCallTimelineItem[]): string {
  let reads = 0;
  let searches = 0;
  for (const item of items) {
    if (item.toolCall.kind === "read") reads += 1;
    else if (item.toolCall.kind === "search") searches += 1;
  }
  if (reads > 0 && searches === 0) return `Read ${reads} files`;
  if (searches > 0 && reads === 0) return `${searches} searches`;
  return `${items.length} read & search calls`;
}

function sameItems(a: TimelineItem[], b: TimelineItem[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Reuse previous `Turn` object references for unchanged turns so `React.memo` on `TurnView`
 * skips settled turns while the trailing active turn streams deltas.
 */
export function stabilizeTurns(prev: Turn[], next: Turn[]): Turn[] {
  if (prev.length === 0) return next;
  const prevById = new Map<string, Turn>();
  for (const t of prev) prevById.set(t.id, t);

  let changed = prev.length !== next.length;
  const out = next.map((turn, idx) => {
    const old = prevById.get(turn.id);
    if (
      old &&
      old.isActive === turn.isActive &&
      old.userMessage === turn.userMessage &&
      old.incoming === turn.incoming &&
      old.finalMessage === turn.finalMessage &&
      sameItems(old.sent, turn.sent) &&
      sameItems(old.steps, turn.steps) &&
      sameItems(old.notices, turn.notices)
    ) {
      if (prev[idx] !== old) changed = true;
      return old;
    }
    changed = true;
    return turn;
  });
  return changed ? out : prev;
}

/** Prefer agent-provided `rawInput.toolSummary` (e.g. from `agy`) over generic tool titles. */
export function toolDisplayTitle(toolCall: ToolCallState): string {
  if (
    toolCall.rawInput &&
    typeof toolCall.rawInput === "object" &&
    !Array.isArray(toolCall.rawInput)
  ) {
    const summary = (toolCall.rawInput as Record<string, unknown>).toolSummary;
    if (typeof summary === "string" && summary.trim()) {
      return summary.trim();
    }
  }
  return toolCall.title;
}

/** What a tool call works on, shown beside its title in muted mono text. */
export interface ToolSubject {
  text: string;
  /** The full value, for the tooltip. */
  tooltip: string;
  /** A path, trimmed from its start so the file name stays visible. */
  isPath: boolean;
}

/** A leading `cd <dir> &&` or `cd <dir>;`, which agents put before most commands. */
const LEADING_CD = /^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*/;

/** The first line of a command, without a leading `cd`, so the line starts with what it runs. */
function commandLine(command: string | undefined): string {
  const first = command?.split("\n", 1)[0]?.trim() ?? "";
  return first.replace(LEADING_CD, "") || first;
}

/**
 * What a tool call works on: the first line of an `execute` call's command, a search's query and
 * scope, or the file it touches, as in `src/a.ts:12` or `src/a.ts +2`. `undefined` when the call
 * names none or the title already holds it (agy titles a command with its command line).
 */
export function toolSubject(toolCall: ToolCallState): ToolSubject | undefined {
  const titles = [toolCall.title, toolDisplayTitle(toolCall)];
  const inTitle = (s: string) => titles.some((t) => t.includes(s));
  const line = toolCall.kind === "execute" ? commandLine(toolCall.command) : "";
  if (line && toolCall.command) {
    return inTitle(line) ? undefined : { text: line, tooltip: toolCall.command, isPath: false };
  }
  const search = toolCall.search;
  if (search) {
    if (inTitle(search.query)) return undefined;
    const text = search.scope ? `${search.query} in ${search.scope}` : search.query;
    return { text, tooltip: text, isPath: false };
  }
  const target = toolCall.target;
  if (!target) return undefined;
  const fileName = target.displayPath.split(/[\\/]/).pop() || target.displayPath;
  if (inTitle(fileName)) return undefined;
  const at = target.line !== undefined ? `:${target.line}` : "";
  const more = target.more > 0 ? ` +${target.more}` : "";
  return { text: `${target.displayPath}${at}${more}`, tooltip: target.path, isPath: true };
}

/** Format a compact relative age ("now", "1m", "12h", "3d") for single-line drawer rows. */
export function formatShortRelative(ts: number, now = Date.now()): string {
  const sec = Math.max(0, Math.floor((now - ts) / 1000));
  if (sec < 60) return "now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `${days}d`;
}

/** How long ago a time was, in words: "just now", "4m ago", "2h ago", "3d ago". */
export function formatRelative(ts: number, now: number): string {
  const short = formatShortRelative(ts, now);
  return short === "now" ? "just now" : `${short} ago`;
}

/**
 * A message's time under it: how long ago, plus the date and clock time when it was not today,
 * as in "2d ago · Nov 27, 14:03". Times in another year also name the year.
 */
export function messageTimeLabel(ts: number, now: number): string {
  const relative = formatRelative(ts, now);
  const date = new Date(ts);
  const today = new Date(now);
  if (date.toDateString() === today.toDateString()) return relative;
  const absolute = date.toLocaleString([], {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
    hour: "2-digit",
    minute: "2-digit",
  });
  return `${relative} · ${absolute}`;
}

export function formatDuration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
}

/** How long a settled turn took, from its prompt to the end of its last item; undefined while active. */
export function turnDurationMs(turn: Turn): number | undefined {
  const { startTs, endTs } = turn.stats;
  if (turn.isActive || startTs === undefined || endTs === undefined || endTs < startTs) {
    return undefined;
  }
  return endTs - startTs;
}

/** When an item finished: a message's or tool call's completion time, else when it started. */
function itemEndTs(item: TimelineItem | undefined): number | undefined {
  if (!item) return undefined;
  if (item.kind === "agent_message") return item.completedAt ?? item.timestamp;
  if (item.kind === "tool_call") return item.toolCall.completedAt ?? item.timestamp;
  return item.timestamp;
}

/**
 * True when `items` hold a message between this session and another one, in either direction,
 * or a prompt relayed from a host session.
 */
export function hasTeamMessage(items: readonly TimelineItem[], sessionId: string): boolean {
  return items.some(
    (item) =>
      (item.kind === "agent_message" && agentMessageRole(item, sessionId) !== "own") ||
      (item.kind === "user_message" && Boolean(item.fromSession)),
  );
}

/**
 * Whom a message this session's agent sent addresses: another agent (`agent`), or the user in
 * another session's chat (`chat`). `undefined` when there is no session `@name` to show, as for
 * the user here or messages logged with an agent label. `name` has the `@`.
 */
export function messageRecipient(
  from: AgentMessageFrom | undefined,
): { kind: "agent" | "chat"; name: string } | undefined {
  const to = from?.to;
  if (!to || to === "you") return undefined;
  const chat = /^you in (@\S+)$/.exec(to);
  if (!chat && !to.startsWith("@")) return undefined;
  return {
    kind: chat ? "chat" : "agent",
    name: chat ? chat[1] : to,
  };
}

/**
 * A thought split into its leading `**Heading**` line, as some agents (Copilot) start each
 * thought, and the rest. `heading` is `undefined` when the thought has none.
 */
export function thoughtParts(text: string): { heading?: string; body: string } {
  const match = /^\*\*([^*\n]+)\*\*[ \t]*(?:\n+|$)/.exec(text);
  if (!match) return { body: text };
  return { heading: match[1].trim(), body: text.slice(match[0].length) };
}

/**
 * A message's first line of text as one line of plain words, for a folded message's preview:
 * Markdown markers, link targets, and component tags dropped. Empty when the message has no text.
 */
export function messagePreview(text: string): string {
  const line =
    text
      .replace(/<[^>\n]*>/g, "")
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l && !/^(```|---|\|)/.test(l)) ?? "";
  return line
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^(#+|>|[-*+]|\d+[.)])\s+/, "")
    .replace(/[*_`~]+/g, "")
    .trim();
}

/** `send_message` as a word of its own in an MCP tool title, as BotDepot's auto-approval matches. */
const SEND_MESSAGE_TITLE_RE = /(?:^|[\s_:./-])send_message(?:$|[\s_:./-])/i;
const SEND_MESSAGE_COMMAND_RE = /\bbotdepot\s+tool\s+send_message\b/;
/** Tool kinds that work on files or run commands, never an MCP `send_message`. */
const NON_MCP_KINDS = new Set(["execute", "read", "edit", "delete", "move", "search"]);

/**
 * A BotDepot `send_message` call: a shell command that runs `botdepot tool send_message`, or an
 * MCP tool titled like `mcp__botdepot__send_message`. A command or file read that only mentions
 * `send_message` is neither.
 */
export function isSendMessageCall(toolCall: ToolCallState): boolean {
  if (toolCall.command !== undefined || toolCall.kind === "execute") {
    return SEND_MESSAGE_COMMAND_RE.test(toolCall.command ?? toolCall.title);
  }
  return !NON_MCP_KINDS.has(toolCall.kind ?? "") && SEND_MESSAGE_TITLE_RE.test(toolCall.title);
}

/** Author label used when quoting an `agent_message` for cross-agent sharing. */
export function quoteAuthorLabel(from: AgentMessageFrom | undefined, fallback = "Agent"): string {
  if (!from) return fallback;
  if (from.to && from.agentName) return `${from.name} (${from.agentName})`;
  return from.name;
}

/**
 * How an `agent_message` relates to the session showing it:
 * - `own`: this session's agent replying in its turn.
 * - `sent`: this session's agent messaging another session (`send_message`).
 * - `wake`: another session's agent messaging this session's agent, which starts a turn.
 * - `note`: another session's agent writing to the user here, without waking this agent.
 */
export type AgentMessageRole = "own" | "sent" | "wake" | "note";

export function agentMessageRole(item: AgentMessageItem, sessionId: string): AgentMessageRole {
  const from = item.from;
  // Without a recipient it is a reply in its own turn, also when copied from another session.
  if (!from?.to) return "own";
  if (from.sessionId === sessionId) return "sent";
  return from.to === "you" ? "note" : "wake";
}

/**
 * Whether `item` opens a turn that takes every later item, so that a timeline cut before it groups
 * into the same turns: it wakes this session's agent, and is not part of a turn that runs.
 */
export function startsCleanTurn(item: TimelineItem, sessionId: string): boolean {
  if (item.kind === "user_message") return !item.steered && !item.toGuests?.length;
  return item.kind === "agent_message" && agentMessageRole(item, sessionId) === "wake";
}

/** The index of the item `id`, or of the first item of the turn `id`; -1 when it is not in `items`. */
export function findItem(items: readonly TimelineItem[], id: string): number {
  const index = items.findIndex((item) => item.id === id);
  if (index >= 0) return index;
  const first = /^(?:note|orphan|background)-(.+)$/.exec(id)?.[1];
  return first === undefined ? -1 : items.findIndex((item) => item.id === first);
}

/**
 * Group a flat `TimelineItem[]` stream into turns.
 * - Whatever wakes this session's agent opens a turn: a `user_message` or a `wake` message.
 * - A `note` from a teammate stays visible as its own `finalMessage`, under the `@name` prompt it
 *   answers when nothing else came in between.
 * - The agent's items after a `@name` prompt or a `note` go back to its open turn, since those
 *   never woke it.
 * - A `turn_end` closes the agent's open turn. Agent items after it, before anything wakes the
 *   agent again, open a `background` turn: work the agent did on its own.
 * - `sent` messages and `notice` items stay visible outside the fold.
 * - The trailing `agent_message` (if nothing follows it) is the turn's `finalMessage`, except while
 *   a multi-step turn is still active, when it stays in `steps` until the turn finishes so
 *   intermediate narration does not bounce between `finalMessage` and `steps`.
 * - Everything else (thoughts, tool calls, and intermediate narration) goes into `steps`.
 */
export function groupTimelineIntoTurns(
  items: TimelineItem[],
  isSessionBusy: boolean,
  sessionId: string,
): Turn[] {
  interface RawTurn {
    id: string;
    userMessage?: Extract<TimelineItem, { kind: "user_message" }>;
    incoming?: AgentMessageItem;
    /** Holds only another agent's `note` or answers a `@name` prompt: never this agent's turn. */
    teamOnly: boolean;
    /** A `turn_end` closed it. */
    ended?: true;
    background?: true;
    /** For a turn opened by a steered prompt: the work start of the turn it was sent into. */
    workStart?: number;
    rest: TimelineItem[];
  }
  const rawTurns: RawTurn[] = [];
  const rawStartTs = (raw: RawTurn) =>
    raw.userMessage?.timestamp ?? raw.incoming?.timestamp ?? raw.rest[0]?.timestamp;

  for (const item of items) {
    const role = item.kind === "agent_message" ? agentMessageRole(item, sessionId) : undefined;
    if (item.kind === "user_message") {
      const teamOnly = Boolean(item.toGuests?.length);
      const running =
        item.steered && !teamOnly ? rawTurns.findLast((t) => !t.teamOnly && !t.ended) : undefined;
      rawTurns.push({
        id: item.id,
        userMessage: item,
        teamOnly,
        ...(running ? { workStart: running.workStart ?? rawStartTs(running) } : {}),
        rest: [],
      });
    } else if (item.kind === "agent_message" && role === "wake") {
      rawTurns.push({ id: item.id, incoming: item, teamOnly: false, rest: [] });
    } else if (item.kind === "agent_message" && role === "note") {
      const current = rawTurns.at(-1);
      if (
        current?.userMessage?.toGuests?.length &&
        !current.rest.some((r) => r.kind !== "notice")
      ) {
        current.rest.push(item);
      } else {
        rawTurns.push({ id: `note-${item.id}`, teamOnly: true, rest: [item] });
      }
    } else if (item.kind === "turn_end") {
      // One `turn_end` also closes the turns that steered prompts opened inside it.
      for (const t of rawTurns) if (!t.teamOnly) t.ended = true;
    } else if (item.kind === "notice") {
      const current = rawTurns.at(-1);
      if (current) current.rest.push(item);
      else rawTurns.push({ id: `orphan-${item.id}`, teamOnly: false, rest: [item] });
    } else {
      // A `@name` prompt or a teammate's note can land while this agent's turn still runs.
      const current = rawTurns.at(-1);
      const target = current?.teamOnly
        ? rawTurns.findLast((t) => !t.teamOnly && !t.ended)
        : current;
      if (target && !target.ended) {
        target.rest.push(item);
      } else if (rawTurns.some((t) => t.ended)) {
        rawTurns.push({
          id: `background-${item.id}`,
          teamOnly: false,
          background: true,
          rest: [item],
        });
      } else {
        rawTurns.push({ id: `orphan-${item.id}`, teamOnly: false, rest: [item] });
      }
    }
  }

  let activeTurnIdx = -1;
  if (isSessionBusy) activeTurnIdx = rawTurns.findLastIndex((t) => !t.teamOnly && !t.ended);

  return rawTurns.map((raw, idx) => {
    const isActive = idx === activeTurnIdx;
    const isSent = (item: TimelineItem) =>
      item.kind === "agent_message" && agentMessageRole(item, sessionId) === "sent";
    const sent = raw.rest.filter((item): item is AgentMessageItem => isSent(item));
    // A delivered message shows as its sent step, so its tool call would repeat it. Failed or
    // running calls stay, as does every call when no message was recorded.
    const isShown = (item: TimelineItem) =>
      !(
        sent.length > 0 &&
        item.kind === "tool_call" &&
        item.toolCall.status === "completed" &&
        isSendMessageCall(item.toolCall)
      );
    const items = raw.rest.filter((item) => item.kind !== "notice" && isShown(item));
    // Sent messages stay among the steps in order but never become the reply.
    const own = items.filter((item) => !isSent(item));

    let finalMessage: AgentMessageItem | undefined;
    if (isActive) {
      if (own.length === 1 && own[0].kind === "agent_message") finalMessage = own[0];
    } else {
      // A settled turn may end with a trailing thought after the reply (e.g. Copilot before
      // `task_complete`); promote that reply as long as no tool call followed it.
      const reply = own.findLast((item) => item.kind !== "agent_thought");
      if (reply?.kind === "agent_message") finalMessage = reply;
    }
    // A notice stays in turn order among the steps, unless it closes a settled turn.
    const lastIndex = raw.rest.findLastIndex((item) => item.kind !== "notice" && isShown(item));
    const closes = (index: number) => !isActive && index > lastIndex;
    const notices = raw.rest.filter(
      (item, index): item is NoticeItem => item.kind === "notice" && closes(index),
    );
    const steps = raw.rest.filter(
      (item, index) =>
        item !== finalMessage && (item.kind === "notice" ? !closes(index) : isShown(item)),
    );

    let toolCount = 0;
    let failedToolCount = 0;
    let thoughtCount = 0;
    let activeLabel: string | undefined;
    let activeSubject: ToolSubject | undefined;

    for (const item of steps) {
      if (item.kind === "tool_call") {
        toolCount += 1;
        if (item.toolCall.status === "failed") failedToolCount += 1;
        if (item.toolCall.status === "in_progress" || item.toolCall.status === "pending") {
          activeLabel = toolDisplayTitle(item.toolCall);
          activeSubject = toolSubject(item.toolCall);
        }
      } else if (item.kind === "agent_thought") {
        thoughtCount += 1;
      }
    }

    if (isActive && !activeLabel) {
      const latest = own.findLast((item) => item !== finalMessage);
      if (latest?.kind === "agent_thought") {
        activeLabel = "Thinking…";
      } else if (latest?.kind === "agent_message" || finalMessage) {
        activeLabel = "Writing response…";
      } else {
        activeLabel = "Working…";
      }
    }

    const startTs =
      raw.userMessage?.timestamp ??
      raw.incoming?.timestamp ??
      steps[0]?.timestamp ??
      finalMessage?.timestamp;
    const endTs = itemEndTs(finalMessage ?? steps[steps.length - 1]);

    return {
      id: raw.id,
      userMessage: raw.userMessage,
      ...(raw.incoming ? { incoming: raw.incoming } : {}),
      ...(raw.background ? { background: true as const } : {}),
      sent,
      steps,
      finalMessage,
      notices,
      isActive,
      stats: {
        toolCount,
        failedToolCount,
        thoughtCount,
        startTs,
        endTs,
        workStartTs: raw.workStart ?? startTs,
        activeLabel,
        ...(activeSubject ? { activeSubject } : {}),
      },
    };
  });
}
