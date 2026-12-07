/** `TeamContext`, team chat messages a session's agent saw in its timeline but was not sent. */

/** Default cap on the characters a `TeamContext` holds. */
export const DEFAULT_TEAM_CONTEXT_CHARS = 20_000;

/**
 * Formatted `<message ... to="...">` entries waiting for the agent's next prompt: the user's
 * `@guest` prompts and guest notes to the user. Keeps at most `maxChars`, dropping the oldest
 * entries first and counting them in an omitted marker.
 */
export class TeamContext {
  private entries: Array<{ seq: number; text: string }> = [];
  private nextSeq = 0;
  private omitted = 0;
  private readonly maxChars: number;

  constructor(maxChars = DEFAULT_TEAM_CONTEXT_CHARS) {
    this.maxChars = maxChars;
  }

  add(entry: string): void {
    const text = entry.length > this.maxChars ? `${entry.slice(0, this.maxChars - 1)}…` : entry;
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
        ? [`[${omitted} earlier team chat message${omitted === 1 ? "" : "s"} omitted]`]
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
