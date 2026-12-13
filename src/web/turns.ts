/** Pure view-layer grouping of flat ACP timeline items into conversational turns with foldable steps. */
import type { AgentMessageFrom, TimelineItem, ToolCallState } from "../protocol/ws-ui.ts";

export interface TurnStats {
  toolCount: number;
  failedToolCount: number;
  thoughtCount: number;
  startTs?: number;
  endTs?: number;
  /** Human-readable label of the currently active or most recent step. */
  activeLabel?: string;
  /** Target file, command, or search query for an active tool call, when not already in the label. */
  activeSubject?: ToolSubject;
}

type AgentMessageItem = Extract<TimelineItem, { kind: "agent_message" }>;

export interface Turn {
  id: string;
  userMessage?: Extract<TimelineItem, { kind: "user_message" }>;
  /** A message from another session's agent that woke this session's agent and opens the turn. */
  incoming?: AgentMessageItem;
  /** Work the agent did on its own after a turn ended, without a prompt. */
  background?: true;
  /** Messages this session's agent sent to another session during the turn, shown outside the fold. */
  sent: AgentMessageItem[];
  /** Thoughts, tool calls, and intermediate narration before the final reply. */
  steps: TimelineItem[];
  /** The trailing assistant reply after the last tool call, shown prominently outside the fold. */
  finalMessage?: Extract<TimelineItem, { kind: "agent_message" }>;
  /** Session or turn notices (info, warning, error), kept visible outside the fold. */
  notices: Extract<TimelineItem, { kind: "notice" }>[];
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
  /** Missing when tool calls come before any text in the turn. */
  lead?: StepText;
  tools: ToolCallTimelineItem[];
}

/**
 * Split a turn's steps at each thought or narration, so the timeline shows what the agent
 * said or thought and folds only the tool calls that followed it.
 */
export function segmentSteps(steps: TimelineItem[]): StepSegment[] {
  const segments: StepSegment[] = [];
  for (const item of steps) {
    if (item.kind === "agent_thought" || item.kind === "agent_message") {
      if (!item.text.trim()) continue;
      segments.push({ id: item.id, lead: item, tools: [] });
    } else if (item.kind === "tool_call") {
      let current = segments[segments.length - 1];
      if (!current) {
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

function capitalize(text: string): string {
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

/** How long ago a time was, in words: "just now", "4m ago", "2h ago", "3d ago". */
export function formatRelative(ts: number, now: number): string {
  const sec = Math.max(0, Math.floor((now - ts) / 1000));
  if (sec < 60) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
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
export function hasTeamMessage(items: TimelineItem[], sessionId: string): boolean {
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
 * Group a flat `TimelineItem[]` stream into turns.
 * - Whatever wakes this session's agent opens a turn: a `user_message` or a `wake` message.
 * - A `note` from a guest stays visible as its own `finalMessage`, under the `@guest` prompt it
 *   answers when nothing else came in between.
 * - The agent's items after a `@guest` prompt or a `note` go back to its open turn, since those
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
    /** Holds only another agent's `note` or answers a `@guest` prompt: never this agent's turn. */
    guestOnly: boolean;
    /** A `turn_end` closed it. */
    ended?: true;
    background?: true;
    rest: TimelineItem[];
  }
  const rawTurns: RawTurn[] = [];

  for (const item of items) {
    const role = item.kind === "agent_message" ? agentMessageRole(item, sessionId) : undefined;
    if (item.kind === "user_message") {
      rawTurns.push({
        id: item.id,
        userMessage: item,
        guestOnly: Boolean(item.toGuests?.length),
        rest: [],
      });
    } else if (item.kind === "agent_message" && role === "wake") {
      rawTurns.push({ id: item.id, incoming: item, guestOnly: false, rest: [] });
    } else if (item.kind === "agent_message" && role === "note") {
      const current = rawTurns.at(-1);
      if (
        current?.userMessage?.toGuests?.length &&
        !current.rest.some((r) => r.kind !== "notice")
      ) {
        current.rest.push(item);
      } else {
        rawTurns.push({ id: `guest-${item.id}`, guestOnly: true, rest: [item] });
      }
    } else if (item.kind === "turn_end") {
      // One `turn_end` also closes the turns that steered prompts opened inside it.
      for (const t of rawTurns) if (!t.guestOnly) t.ended = true;
    } else if (item.kind === "notice") {
      const current = rawTurns.at(-1);
      if (current) current.rest.push(item);
      else rawTurns.push({ id: `orphan-${item.id}`, guestOnly: false, rest: [item] });
    } else {
      // A `@guest` prompt or a guest note can land while this agent's turn still runs.
      const current = rawTurns.at(-1);
      const target = current?.guestOnly
        ? rawTurns.findLast((t) => !t.guestOnly && !t.ended)
        : current;
      if (target && !target.ended) {
        target.rest.push(item);
      } else if (rawTurns.some((t) => t.ended)) {
        rawTurns.push({
          id: `background-${item.id}`,
          guestOnly: false,
          background: true,
          rest: [item],
        });
      } else {
        rawTurns.push({ id: `orphan-${item.id}`, guestOnly: false, rest: [item] });
      }
    }
  }

  let activeTurnIdx = -1;
  if (isSessionBusy) activeTurnIdx = rawTurns.findLastIndex((t) => !t.guestOnly && !t.ended);

  return rawTurns.map((raw, idx) => {
    const isActive = idx === activeTurnIdx;
    const notices: Extract<TimelineItem, { kind: "notice" }>[] = [];
    const nonNotices: TimelineItem[] = [];

    const sent: AgentMessageItem[] = [];
    for (const item of raw.rest) {
      if (item.kind === "notice") notices.push(item);
      else if (item.kind === "agent_message" && agentMessageRole(item, sessionId) === "sent") {
        sent.push(item);
      } else nonNotices.push(item);
    }
    // A delivered message shows as its sent step, so its tool call would repeat it. Failed or
    // running calls stay, as does every call when no message was recorded.
    if (sent.length > 0) {
      for (let i = nonNotices.length - 1; i >= 0; i--) {
        const item = nonNotices[i];
        if (
          item.kind === "tool_call" &&
          item.toolCall.status === "completed" &&
          isSendMessageCall(item.toolCall)
        ) {
          nonNotices.splice(i, 1);
        }
      }
    }

    let finalMessage: Extract<TimelineItem, { kind: "agent_message" }> | undefined;
    let finalIndex = -1;
    const last = nonNotices[nonNotices.length - 1];
    const hasEarlierSteps = nonNotices.length > 1;
    if (isActive) {
      if (last && last.kind === "agent_message" && !hasEarlierSteps) {
        finalMessage = last;
        finalIndex = nonNotices.length - 1;
      }
    } else {
      // A settled turn may end with a trailing thought after the reply (e.g. Copilot before
      // `task_complete`); promote that reply as long as no tool call followed it.
      for (let i = nonNotices.length - 1; i >= 0; i--) {
        const item = nonNotices[i];
        if (item.kind === "agent_thought") continue;
        if (item.kind === "agent_message") {
          finalMessage = item;
          finalIndex = i;
        }
        break;
      }
    }

    const steps =
      finalIndex >= 0
        ? [...nonNotices.slice(0, finalIndex), ...nonNotices.slice(finalIndex + 1)]
        : nonNotices;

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
      const latest = steps[steps.length - 1];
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
        activeLabel,
        ...(activeSubject ? { activeSubject } : {}),
      },
    };
  });
}
