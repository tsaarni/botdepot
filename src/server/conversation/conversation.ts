/**
 * One conversation with the agent: its timeline, where it can rewind to, and its usage. A running
 * session and the replay of its log both change it here, so they agree.
 */
import type { TimelineItem, ToolCallState, UsageInfo } from "../../protocol/ws-ui.ts";
import type { RewindPoint } from "../agent/agent.ts";
import { type SessionLogRecord, timelineItemOf } from "./session-log.ts";

export class Conversation {
  /** The timeline, in the order it shows. Change it with `put` and `apply`. */
  readonly items: TimelineItem[] = [];
  /** Where the agent can rewind to, by the id of the prompt it comes just before. */
  readonly rewindPoints = new Map<string, RewindPoint>();
  usage?: UsageInfo;
  /** The agent's title for the conversation; the session's name may differ. */
  title?: string;
  /** The ACP session the agent holds it in. */
  acpSessionId?: string;
  /**
   * The point the last rewind forked at, until the next prompt takes it: the history before that
   * prompt is that point. Agents announce no cursor for the first prompt of a fork. Not logged.
   */
  forkedAt?: RewindPoint;

  item(id: string): TimelineItem | undefined {
    return this.items.findLast((item) => item.id === id);
  }

  toolCall(toolCallId: string): ToolCallState | undefined {
    const item = this.item(toolItemId(toolCallId));
    return item?.kind === "tool_call" ? item.toolCall : undefined;
  }

  /** The ids of the steered messages the agent has not taken in yet, in send order. */
  pendingSteers(): string[] {
    return this.items.filter(isPendingSteer).map((item) => item.id);
  }

  /**
   * Replace the item with the same id, or add `item`: at the end, except that what the agent
   * writes or does goes before the first pending steer, which it has not seen. Returns the id of
   * the steer it was added before.
   */
  put(item: TimelineItem): string | undefined {
    const index = this.items.findLastIndex((i) => i.id === item.id);
    if (index >= 0) {
      this.items[index] = item;
      return undefined;
    }
    const fromAgent = item.kind !== "user_message" && item.kind !== "notice";
    const steer = fromAgent ? this.items.findIndex(isPendingSteer) : -1;
    if (steer < 0) {
      this.items.push(item);
      return undefined;
    }
    const beforeId = this.items[steer].id;
    this.items.splice(steer, 0, item);
    return beforeId;
  }

  /** Make the change `record` stands for. Records about the session itself change nothing. */
  apply(record: SessionLogRecord): void {
    switch (record.type) {
      case "user_message":
      case "agent_thought":
      case "agent_message":
      case "tool_call":
      case "notice":
      case "turn_end": {
        const item = timelineItemOf(record);
        // An item is logged again when it changes; it keeps its first time.
        item.timestamp = this.item(item.id)?.timestamp ?? item.timestamp;
        if (item.kind === "user_message" && this.rewindPoints.has(item.id)) item.rewindable = true;
        this.put(item);
        return;
      }
      case "rewind_point": {
        const item = this.item(record.itemId);
        if (item?.kind !== "user_message") return;
        this.rewindPoints.set(item.id, record.point);
        this.put({ ...item, rewindable: true });
        return;
      }
      case "compact":
        for (const id of this.rewindPoints.keys()) {
          const item = this.item(id);
          if (item?.kind !== "user_message") continue;
          const { rewindable: _, ...rest } = item;
          this.put(rest);
        }
        this.rewindPoints.clear();
        this.forkedAt = undefined;
        return;
      case "rewind": {
        const index = this.items.findIndex((item) => item.id === record.itemId);
        if (index < 0) return;
        for (const item of this.items.splice(index)) this.rewindPoints.delete(item.id);
        this.usage = undefined;
        return;
      }
      case "usage":
        this.usage = record.usage;
        return;
      case "conversation_title":
        this.title = record.title;
        return;
      case "acp_session":
        this.acpSessionId = record.acpSessionId;
        return;
    }
  }
}

/** The timeline item id of the tool call `toolCallId`. */
export function toolItemId(toolCallId: string): string {
  return `tool:${toolCallId}`;
}

/** Whether a tool call with `status` has ended, so no update will follow. */
export function isTerminalToolStatus(status: string): boolean {
  return status === "completed" || status === "failed" || status === "cancelled";
}

function isPendingSteer(item: TimelineItem): boolean {
  return item.kind === "user_message" && item.steered === "pending";
}
