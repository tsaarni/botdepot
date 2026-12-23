/** The prompts a session's composer recalls with ↑, kept across `/clear` and rewind. */

/** The most prompts a session keeps when it is loaded from its log; older ones drop off first. */
export const PROMPT_HISTORY_LIMIT = 200;

/**
 * `history` with `text` added as the newest prompt, unless it is empty (an attachment alone) or
 * repeats the newest one. It never drops entries, so the composer's place in it stays put.
 */
export function withPrompt(history: readonly string[], text: string): string[] {
  if (!text || history[history.length - 1] === text) return history as string[];
  return [...history, text];
}

/** Whether ↑ recalls a command BotDepot ran itself: all but `/clear`, which drops the conversation. */
export function recallsCommand(command: string): boolean {
  return !/^\/clear(\s|$)/.test(command);
}
