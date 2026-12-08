/** Find what the composer completes at the caret: a `/command`, `/invite`/`/uninvite` argument, or `@` mention. */

/** The span of text being completed, up to the caret, and the query text. */
export type CompletionTrigger =
  | {
      kind: "command";
      /** Index of the `/`. */
      start: number;
      /** Index where the completed text ends: the caret. */
      end: number;
      /** The text between `/` and `end`. */
      query: string;
    }
  | {
      kind: "command_arg";
      command: "invite" | "uninvite";
      /** Index where the argument begins. */
      start: number;
      /** Index where the completed text ends: the caret. */
      end: number;
      /** The argument text typed so far. */
      query: string;
    }
  | {
      kind: "mention";
      /** Index of the `@`. */
      start: number;
      /** Index where the completed text ends: the caret. */
      end: number;
      /** The text between `@` and `end`. */
      query: string;
    }
  | {
      kind: "path";
      /** Index where `./`, `../`, `~/`, or `/` starts. */
      start: number;
      /** Index where the completed text ends: the caret. */
      end: number;
      /** The path typed so far, including `./`, `../`, `~/`, or `/`. */
      query: string;
    };

/**
 * The trigger at `caret` in `text`, or `null` for none. A command is a draft that is only `/word`
 * with the caret at its end; a command argument is `/invite <query>` or `/uninvite <query>`;
 * a mention is `@` and the non-space text before the caret, at the start of the text or after whitespace.
 */
export function findTrigger(text: string, caret: number): CompletionTrigger | null {
  const command = /^\/([^/\s]*)$/.exec(text);
  if (command && caret === text.length) {
    return { kind: "command", start: 0, end: caret, query: command[1] };
  }
  const before = text.slice(0, caret);
  const cmdArg = /^\/(invite|uninvite)\s+(\S*)$/.exec(before);
  if (cmdArg && !/^\S/.test(text.slice(caret))) {
    const query = cmdArg[2];
    return {
      kind: "command_arg",
      command: cmdArg[1] as "invite" | "uninvite",
      start: caret - query.length,
      end: caret,
      query,
    };
  }
  const mention = /(?:^|\s)@(\S*)$/.exec(before);
  if (mention && !/^\S/.test(text.slice(caret))) {
    const query = mention[1];
    return { kind: "mention", start: caret - query.length - 1, end: caret, query };
  }
  const barePath = /(?:^|\s)((?:\.\.?|~)?\/\S*)$/.exec(before);
  if (barePath && !/^\S/.test(text.slice(caret))) {
    const query = barePath[1];
    return { kind: "path", start: caret - query.length, end: caret, query };
  }
  return null;
}

/**
 * True when an `@` mention at `triggerStart` is at the start of the prompt or preceded only by
 * other linked `@<handle>` mentions, so guest completion should appear.
 */
export function isLeadingMention(
  text: string,
  triggerStart: number,
  linkedHandles: Iterable<string>,
): boolean {
  const prefix = text.slice(0, triggerStart).trim();
  if (!prefix) return true;
  const known = linkedHandles instanceof Set ? linkedHandles : new Set(linkedHandles);
  for (const token of prefix.split(/\s+/)) {
    if (!token.startsWith("@") || !known.has(token.slice(1))) return false;
  }
  return true;
}

/** Leading `@<handle>` mentions in `text` that match `linkedHandles`, in order without duplicates. */
export function leadingMentionHandles(text: string, linkedHandles: Iterable<string>): string[] {
  const known = linkedHandles instanceof Set ? linkedHandles : new Set(linkedHandles);
  if (known.size === 0) return [];
  const handles: string[] = [];
  const seen = new Set<string>();
  let pos = 0;
  while (pos < text.length) {
    while (pos < text.length && /\s/.test(text[pos])) pos++;
    if (text[pos] !== "@") break;
    const end = text.slice(pos).search(/\s/);
    const tokenEnd = end < 0 ? text.length : pos + end;
    const candidate = text.slice(pos + 1, tokenEnd);
    if (!known.has(candidate)) break;
    if (!seen.has(candidate)) {
      seen.add(candidate);
      handles.push(candidate);
    }
    pos = tokenEnd;
  }
  return handles;
}

/** A key that changes whenever the trigger's kind, command, position, or query changes. */
export function triggerKey(trigger: CompletionTrigger | null): string | null {
  if (!trigger) return null;
  return trigger.kind === "command_arg"
    ? `${trigger.kind}:${trigger.command}:${trigger.start}:${trigger.query}`
    : `${trigger.kind}:${trigger.start}:${trigger.query}`;
}
