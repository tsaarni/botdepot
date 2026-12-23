/** The prompts a session's composer recalls with ↑, kept across `/clear` and rewind. */
import type { TimelineItem } from "../../protocol/ws-ui.ts";

/** The most prompts a session keeps when it is loaded from its log; older ones drop off first. */
export const PROMPT_HISTORY_LIMIT = 200;

/**
 * `history` with `text` added as the newest prompt, unless it is empty (an attachment alone) or
 * repeats the newest one. It never drops entries, so the composer's place in it stays put.
 */
function withPrompt(history: string[], text: string): string[] {
  if (!text || history.at(-1) === text) return history;
  return [...history, text];
}

/** Whether ↑ recalls a command BotDepot ran itself: all but `/clear`, which drops the conversation. */
function recallsCommand(command: string): boolean {
  return !/^\/clear(\s|$)/.test(command);
}

/**
 * `history` after the timeline gained `item`: a prompt the user typed here, or a command BotDepot
 * ran, is added. Returns `history` itself when nothing is.
 */
export function withItem(history: string[], item: TimelineItem): string[] {
  if (item.kind === "user_message" && !item.fromSession) return withPrompt(history, item.text);
  if (item.kind === "notice" && item.command && recallsCommand(item.command)) {
    return withPrompt(history, item.command);
  }
  return history;
}
