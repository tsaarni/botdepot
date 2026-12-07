/**
 * The GitHub Copilot CLI (`copilot --acp`) extension: marks BotDepot as a person-driven client and
 * turns Copilot's `Info:` status chunks into notices. See `docs/acp-capabilities-copilot.md`.
 */
import type { AgentEvent } from "./agent-adapter.ts";
import type { AgentExtension } from "./agent-extension.ts";

/** `Info:` and the notice text after it, if any. */
const INFO = /^Info:(?:\s+([\s\S]*))?$/;
/** Sent on cancel, on a rejected tool call, and when a prompt interrupts a turn. */
const CANCELLED = "Operation cancelled by user";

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

export const copilotExtension: AgentExtension = {
  id: "copilot",
  // Copilot treats a client as automation unless it says it is driven by a person.
  clientMeta: { "github.com/copilot": { interactive: true } },
  match(init) {
    return init.agentInfo?.name === "Copilot";
  },
  open() {
    return {
      sessionUpdate(_acpSessionId, update) {
        return update.sessionUpdate === "agent_message_chunk" ? copilotNotice(update) : undefined;
      },
    };
  },
};
