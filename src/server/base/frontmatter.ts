/** Splits the `---` frontmatter of BotDepot's own Markdown files (guides, skills), and of exported documents, from their body. */

/** A file's `key: value` frontmatter lines, unquoted, and the trimmed body after them. */
export interface Frontmatter {
  fields: Map<string, string>;
  body: string;
  /** How many characters of the text the frontmatter takes, with its last line break. */
  length: number;
}

/**
 * Parse frontmatter of one `key: value` per line; a quoted value loses its quotes. Not YAML:
 * lists, multi-line values and escapes are not supported. Returns `null` without frontmatter.
 */
export function splitFrontmatter(text: string): Frontmatter | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) return null;
  const fields = new Map<string, string>();
  for (const line of match[1].split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const value = line.slice(colon + 1).trim();
    fields.set(line.slice(0, colon).trim(), value.replace(/^(["'])(.*)\1$/, "$2"));
  }
  return { fields, body: text.slice(match[0].length).trim(), length: match[0].length };
}
