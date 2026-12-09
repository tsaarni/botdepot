/**
 * Team chat frames: the `botdepot-team-*` XML elements BotDepot writes into agent prompts, and the
 * escaping that keeps agent-written text from forming them. See `docs/team-chat-protocol.md`.
 */

const OPCODES = ["hello", "join", "part", "msg", "reply"];

/**
 * Source of a regex matching the `<` that opens a frame tag: `<botdepot-team-msg`, `</botdepot-team-msg`,
 * and so on, ending at whitespace, `/`, `>`, or the end of text. Use with the `gi` flags.
 */
export const FRAME_TAG_START = `<(?=\\/?botdepot-team-(?:${OPCODES.join("|")})(?:[\\s/>]|$))`;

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
