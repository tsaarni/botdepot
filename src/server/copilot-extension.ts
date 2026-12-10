/**
 * The GitHub Copilot CLI (`copilot --acp`) extension: marks BotDepot as a person-driven client,
 * turns Copilot's `Info:` status chunks into notices, hides autopilot's `Task completion`
 * loop-control tool call (and its redundant summary echo), and hides sub-agent text. See
 * `docs/acp-capabilities-copilot.md`.
 */
import type * as acp from "@agentclientprotocol/sdk/unstable";
import type { AgentEvent } from "./agent-adapter.ts";
import { type AgentExtension, record } from "./agent-extension.ts";

/** `Info:` and the notice text after it, if any. */
const INFO = /^Info:(?:\s+([\s\S]*))?$/;
/** Sent on cancel, on a rejected tool call, and when a prompt interrupts a turn. */
const CANCELLED = "Operation cancelled by user";
/** Title Copilot's autopilot mode uses for its internal `task_complete` tool call. */
const TASK_COMPLETION_TITLE = "Task completion";

interface CopilotTurnState {
  /** True once a model reply arrived after the last real tool call in this turn. */
  hasReply: boolean;
  /** Active `Task completion` tool call ids whose updates should be suppressed. */
  taskCompleteIds: Set<string>;
  /** Drop the echoed summary `agent_message_chunk`s after `Task completion` when a reply already exists. */
  dropSummary: boolean;
}

/**
 * The notice events for a Copilot status chunk: an `agent_message_chunk` text without `messageId`
 * that starts with `Info: `. Undefined for anything else, including slash command output.
 */
function copilotNotice(update: {
  messageId?: unknown;
  content?: { type?: string; text?: unknown };
}): AgentEvent[] | undefined {
  if (update.messageId || update.content?.type !== "text") return undefined;
  const text = typeof update.content.text === "string" ? update.content.text.trim() : "";
  const match = INFO.exec(text);
  if (!match) return undefined;
  const message = match[1] ?? "";
  if (!message || message === CANCELLED) return [];
  return [{ type: "notice", severity: "info", message }];
}

function isTaskCompletion(
  update: Extract<acp.SessionUpdate, { sessionUpdate: "tool_call" }>,
): boolean {
  return (
    update.title === TASK_COMPLETION_TITLE && (update.kind === undefined || update.kind === "other")
  );
}

export const copilotExtension: AgentExtension = {
  id: "copilot",
  // Copilot treats a client as automation unless it says it is driven by a person.
  clientMeta: { "github.com/copilot": { interactive: true } },
  match(init) {
    return init.agentInfo?.name === "Copilot";
  },
  open() {
    const turns = new Map<string, CopilotTurnState>();
    const turnFor = (sessionId: string): CopilotTurnState => {
      let state = turns.get(sessionId);
      if (!state) {
        state = { hasReply: false, taskCompleteIds: new Set(), dropSummary: false };
        turns.set(sessionId, state);
      }
      return state;
    };

    return {
      sessionUpdate(acpSessionId, update) {
        // A sub-agent's text streams on this session tagged `_meta["github.com/copilot"].agentId`.
        // BotDepot has no sub-agent view: its replies and thoughts are dropped (the sub-agent
        // tool call's `content` holds its report), and its tool calls show among this agent's steps.
        if (
          (update.sessionUpdate === "agent_message_chunk" ||
            update.sessionUpdate === "agent_thought_chunk") &&
          record(record(update._meta)?.["github.com/copilot"])?.agentId !== undefined
        ) {
          return [];
        }
        const state = turnFor(acpSessionId);
        if (update.sessionUpdate === "tool_call") {
          if (isTaskCompletion(update)) {
            state.taskCompleteIds.add(update.toolCallId);
            state.dropSummary = state.hasReply;
            return [];
          }
          state.hasReply = false;
          state.dropSummary = false;
          return undefined;
        }
        if (update.sessionUpdate === "tool_call_update") {
          if (state.taskCompleteIds.has(update.toolCallId)) {
            if (update.status === "completed" || update.status === "failed") {
              state.taskCompleteIds.delete(update.toolCallId);
            }
            return [];
          }
          state.dropSummary = false;
          return undefined;
        }
        if (update.sessionUpdate === "agent_thought_chunk") {
          state.dropSummary = false;
          return undefined;
        }
        if (update.sessionUpdate === "agent_message_chunk") {
          const notice = copilotNotice(update);
          if (notice) return notice;
          if (state.dropSummary) return [];
          if (update.content.type === "text" && update.content.text.trim()) {
            state.hasReply = true;
          }
          return undefined;
        }
        return undefined;
      },
      endTurn(acpSessionId) {
        turns.delete(acpSessionId);
      },
    };
  },
};
