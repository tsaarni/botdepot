/**
 * Formats a session's timeline for the UI: the Markdown of replies and notices, and the diffs of
 * tool calls. One queue does both, the item added last first, so a live reply never waits for the
 * diffs of a reopened session, and those fill in from the bottom up.
 */
import { setImmediate as nextTick } from "node:timers/promises";
import type { ServerToUiMessage, TimelineItem } from "../../protocol/ws-ui.ts";
import type { Conversation } from "../conversation/conversation.ts";
import { compileMarkdownBlocks } from "../documents/markdown.ts";
import { highlightDiffs, needsHighlight } from "./tool-diffs.ts";

/** How often a streaming reply is formatted, so formatting follows the text within this time (ms). */
const STREAM_FORMAT_MS = 50;

/** A timeline item that shows Markdown: a reply, or a notice with details. */
type MarkdownItem = Extract<TimelineItem, { kind: "agent_message" | "notice" }>;

/** The Markdown `item` shows, or undefined when it shows none. */
function markdownOf(item: TimelineItem): { item: MarkdownItem; text: string } | undefined {
  if (item.kind === "agent_message" && item.text.trim()) return { item, text: item.text };
  if (item.kind === "notice" && item.details?.trim()) return { item, text: item.details };
  return undefined;
}

function hasNewDiffs(item: TimelineItem): boolean {
  return item.kind === "tool_call" && needsHighlight(item.toolCall.content);
}

/** Format the replies and notice details in `items` that are not yet, without telling the UI. */
export async function formatReplies(items: readonly TimelineItem[]): Promise<void> {
  for (const item of items) {
    const md = markdownOf(item);
    if (md && !md.item.blocks) md.item.blocks = await compileMarkdownBlocks(md.text, []);
  }
}

/** Highlight the diffs in `items` that are not yet, without telling the UI. */
export async function formatDiffs(items: readonly TimelineItem[]): Promise<void> {
  for (const item of items) {
    if (item.kind !== "tool_call" || !hasNewDiffs(item)) continue;
    await highlightDiffs(item.toolCall.content);
    await nextTick();
  }
}

interface TimelineFormatterOptions {
  sessionId: string;
  /** The current conversation, which `/clear` and Resume replace. */
  conversation: () => Conversation;
  emit: (msg: ServerToUiMessage) => void;
  /** The diffs of a tool call are now highlighted. */
  onDiffs: (toolCallId: string) => void;
}

export class TimelineFormatter {
  private readonly options: TimelineFormatterOptions;
  /** The waiting items by id, the next one last, each with what to call once it is formatted. */
  private readonly waiting = new Map<string, (() => void)[]>();
  private running = false;
  /** The streaming reply's next format, and when its last one started (ms). */
  private stream?: { itemId: string; timer?: NodeJS.Timeout; at: number };

  constructor(options: TimelineFormatterOptions) {
    this.options = options;
  }

  /** Format the item `id` as it is when its turn comes, and send what changed. Resolves then. */
  format(id: string): Promise<void> {
    if (this.stream?.itemId === id) {
      clearTimeout(this.stream.timer);
      this.stream.timer = undefined;
    }
    return new Promise((resolve) => {
      const resolves = this.waiting.get(id) ?? [];
      this.waiting.delete(id);
      this.waiting.set(id, [...resolves, resolve]);
      if (!this.running) void this.run();
    });
  }

  /**
   * Format a streaming reply at most every `STREAM_FORMAT_MS`: at once after a pause, else when
   * the interval since the last time ends.
   */
  formatStream(id: string): void {
    if (this.stream?.itemId !== id) {
      clearTimeout(this.stream?.timer);
      this.stream = { itemId: id, at: 0 };
    }
    const { stream } = this;
    if (stream.timer) return;
    const wait = Math.max(0, stream.at + STREAM_FORMAT_MS - Date.now());
    stream.timer = setTimeout(() => {
      stream.at = Date.now();
      void this.format(id);
    }, wait);
  }

  /** Highlight the diffs in `items` that are not yet, as in archived sessions, and send them. */
  formatOldDiffs(items: readonly TimelineItem[]): void {
    for (const item of items) {
      if (hasNewDiffs(item)) void this.format(item.id);
    }
  }

  private async run(): Promise<void> {
    this.running = true;
    while (this.waiting.size > 0) {
      // Formatting blocks the server, so let other work in before each item.
      await nextTick();
      const [id, resolves] = [...this.waiting].at(-1) as [string, (() => void)[]];
      this.waiting.delete(id);
      // A rewind may have dropped the item.
      const item = this.options.conversation().item(id);
      try {
        if (item) await this.formatItem(item);
      } catch {
        // The browser shows a reply's text as it is, and a diff without its lines.
      }
      for (const resolve of resolves) resolve();
    }
    this.running = false;
  }

  private async formatItem(item: TimelineItem): Promise<void> {
    if (item.kind === "tool_call") {
      const { toolCallId, content } = item.toolCall;
      const done = await highlightDiffs(content);
      // An update may have replaced the content meanwhile; its new diffs wait on their own.
      const now = this.options.conversation().toolCall(toolCallId)?.content;
      const diffs = done.filter(({ index }) => now?.[index] === content?.[index]);
      if (diffs.length > 0) {
        const { sessionId, emit } = this.options;
        emit({ type: "timeline.diffs", sessionId, itemId: item.id, diffs });
        this.options.onDiffs(toolCallId);
      }
      return;
    }
    const md = markdownOf(item);
    if (!md) return;
    const prev = md.item.blocks ?? [];
    const blocks = await compileMarkdownBlocks(md.text, prev);
    md.item.blocks = blocks;
    const message = {
      type: "timeline.block" as const,
      sessionId: this.options.sessionId,
      itemId: item.id,
      count: blocks.length,
    };
    const changed = blocks.filter((block) => prev[block.index]?.key !== block.key);
    for (const block of changed) this.options.emit({ ...message, block });
    if (changed.length === 0 && blocks.length !== prev.length) this.options.emit(message);
  }
}
