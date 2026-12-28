/**
 * Team chat frames: the `botdepot-team-*` XML elements BotDepot writes into agent prompts, the
 * escaping that keeps agent-written text from forming them, and the leading `@name` mentions that
 * route a prompt to linked sessions. See `docs/protocol-team-chat.md`.
 */

const OPCODES = ["hello", "join", "part", "msg", "reply"];

/**
 * Source of a regex matching the `<` that opens a frame tag: `<botdepot-team-msg`, `</botdepot-team-msg`,
 * and so on, or the `<botdepot-ui>` of BotDepot's instructions to an agent, ending at whitespace, `/`, `>`, or the end of text. Use with the `gi` flags.
 */
export const FRAME_TAG_START = `<(?=\\/?botdepot-(?:ui|team-(?:${OPCODES.join("|")}))(?:[\\s/>]|$))`;

const frameTagStart = new RegExp(FRAME_TAG_START, "gi");

/** `text` with the `<` of every frame tag written as `&lt;`, also inside code. */
export function escapeFrameTags(text: string): string {
  return text.replace(frameTagStart, "&lt;");
}

/**
 * A team post: `from` and `to` are `@name` or `user`; `to` may list several, space-separated.
 * `sessionId` is the session the post was written in: the sending agent's own session, or the
 * session whose user wrote it.
 */
export interface TeamPost {
  from: string;
  sessionId: string;
  to: string;
  body: string;
}

/** The `botdepot-team-msg` frame for `post`, with its body escaped. */
export function formatPost(post: TeamPost): string {
  return `<botdepot-team-msg from="${post.from}" session_id="${post.sessionId}" to="${post.to}">\n${escapeFrameTags(post.body)}\n</botdepot-team-msg>`;
}

/** The `botdepot-team-part` frame for `@name` (given without `@`). */
export function formatMemberPart(name: string): string {
  return `<botdepot-team-part member="@${name}"/>`;
}

/**
 * Parse leading `@name` mentions that match `linkedNames` from the start of `text`.
 * Stops at the first token that is not a linked guest mention.
 */
export function parseLeadingMentions(
  text: string,
  linkedNames: Iterable<string>,
): { names: string[]; rest: string } {
  const known = linkedNames instanceof Set ? linkedNames : new Set(linkedNames);
  if (known.size === 0) return { names: [], rest: text };

  const names: string[] = [];
  let pos = 0;
  while (pos < text.length) {
    while (pos < text.length && /\s/.test(text[pos])) pos++;
    if (text[pos] !== "@") break;
    const end = text.slice(pos).search(/\s/);
    const tokenEnd = end < 0 ? text.length : pos + end;
    const candidate = text.slice(pos + 1, tokenEnd);
    if (!known.has(candidate)) break;
    if (!names.includes(candidate)) names.push(candidate);
    pos = tokenEnd;
  }

  if (names.length === 0) return { names: [], rest: text };
  return { names, rest: text.slice(pos).replace(/^\s+/, "") };
}
