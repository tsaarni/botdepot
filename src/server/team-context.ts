/** `TeamContext`, team chat posts a session's agent saw in its timeline but was not sent. */
import { formatPost, type TeamPost } from "../shared/team-frame.ts";

/** Default cap on the characters a `TeamContext` holds. */
export const DEFAULT_TEAM_CONTEXT_CHARS = 20_000;

/**
 * Posts waiting for the agent's next prompt as `botdepot-team-msg` frames: the user's `@guest` prompts
 * and guest notes to the user. Keeps about `maxChars`, dropping the oldest first and counting them
 * in an omitted comment; a longer post has its body shortened before framing.
 */
export class TeamContext {
  private entries: Array<{ seq: number; text: string }> = [];
  private nextSeq = 0;
  private omitted = 0;
  private readonly maxChars: number;

  constructor(maxChars = DEFAULT_TEAM_CONTEXT_CHARS) {
    this.maxChars = maxChars;
  }

  add(post: TeamPost): void {
    const body =
      post.body.length > this.maxChars ? `${post.body.slice(0, this.maxChars - 1)}…` : post.body;
    const text = formatPost({ ...post, body });
    this.entries.push({ seq: this.nextSeq++, text });
    let total = this.entries.reduce((sum, e) => sum + e.text.length, 0);
    while (total > this.maxChars && this.entries.length > 1) {
      total -= this.entries.shift()?.text.length ?? 0;
      this.omitted++;
    }
  }

  /**
   * The pending entries as one block, or `undefined` when nothing waits. `commit()` drops only
   * what this block held, so entries added meanwhile wait for the next prompt.
   */
  take(): { text: string; commit: () => void } | undefined {
    const last = this.entries.at(-1);
    if (!last) return undefined;
    const omitted = this.omitted;
    const marker =
      omitted > 0
        ? [`<!-- ${omitted} earlier team chat post${omitted === 1 ? "" : "s"} omitted -->`]
        : [];
    return {
      text: [...marker, ...this.entries.map((e) => e.text)].join("\n\n"),
      commit: () => {
        this.entries = this.entries.filter((e) => e.seq > last.seq);
        // The cap drops oldest first, so entries newer than this block that are gone were omitted.
        this.omitted = (this.entries[0]?.seq ?? this.nextSeq) - (last.seq + 1);
      },
    };
  }

  clear(): void {
    this.entries = [];
    this.omitted = 0;
  }
}
