/** How an earlier conversation reads in lists and headings. */
import type { EarlierConversation } from "../../protocol/ws-ui.ts";
import { costLabel, formatStart, plural } from "../base/format.ts";

/** The name of an earlier conversation: the agent's title, else its first prompt. */
export function conversationLabel(conversation: EarlierConversation): string {
  return conversation.title ?? conversation.firstPrompt ?? "Untitled conversation";
}

/** Its start, prompts, and cost, as one muted line. */
export function conversationMeta(conversation: EarlierConversation): string {
  return [
    formatStart(conversation.startedAt),
    plural(conversation.prompts, "prompt", "prompts"),
    conversation.cost ? costLabel(conversation.cost) : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
}
