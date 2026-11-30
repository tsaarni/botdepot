/** Find what the composer completes at the caret: a `/command` or an `@path` mention. */

/** The span of text being completed: from its `/` or `@` to the caret, and the text after the sign. */
export interface CompletionTrigger {
  kind: "command" | "mention";
  /** Index of the `/` or `@`. */
  start: number;
  /** Index where the completed text ends: the caret. */
  end: number;
  /** The text between the sign and `end`. */
  query: string;
}

/**
 * The trigger at `caret` in `text`, or `null` for none. A command is a draft that is only `/word`
 * with the caret at its end; a mention is `@` and the non-space text before the caret, at the start
 * of the text or after whitespace.
 */
export function findTrigger(text: string, caret: number): CompletionTrigger | null {
  const command = /^\/(\S*)$/.exec(text);
  if (command && caret === text.length) {
    return { kind: "command", start: 0, end: caret, query: command[1] };
  }
  const before = text.slice(0, caret);
  const mention = /(?:^|\s)@(\S*)$/.exec(before);
  if (mention && !/^\S/.test(text.slice(caret))) {
    const query = mention[1];
    return { kind: "mention", start: caret - query.length - 1, end: caret, query };
  }
  return null;
}

/** A key that changes whenever the trigger's kind, position, or query changes. */
export function triggerKey(trigger: CompletionTrigger | null): string | null {
  return trigger ? `${trigger.kind}:${trigger.start}:${trigger.query}` : null;
}
