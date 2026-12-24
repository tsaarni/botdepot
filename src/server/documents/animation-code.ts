/** The code that an animation shows: its lines, and their colors in both themes. */
import { type RecordedStep, type Recording, recordingLimits } from "../../figure/recording.ts";
import type { HighlightToken } from "../../protocol/rest-api.ts";
import { ScriptError } from "./animation-arguments.ts";

/** The most lines of a block of code. */
const MOST_LINES = 60;

/**
 * The lines of `source`, without empty ones around them and without what all are indented by. It can
 * be written inside the script, with its indent.
 */
export function codeLines(source: string): string[] {
  const all = source
    .replaceAll("\t", "  ")
    .split(/\r?\n/)
    .map((line) => line.trimEnd());
  const first = all.findIndex(Boolean);
  if (first < 0) throw new ScriptError("code() needs at least one line.");
  const lines = all.slice(first, all.findLastIndex(Boolean) + 1);
  if (lines.length > MOST_LINES)
    throw new ScriptError(
      `code() takes at most ${MOST_LINES} lines, and this has ${lines.length}. Show the part that matters.`,
    );
  if (lines.some((line) => line.length > recordingLimits.text))
    throw new ScriptError("A line of the code is too long.");
  const indents = lines.filter(Boolean).map((line) => /^ */.exec(line)?.[0].length ?? 0);
  const indent = Math.min(...indents);
  return lines.map((line) => line.slice(indent));
}

/** The colored words of each line of code, by its step and id as `itemKey` writes them. */
export type CodeColors = ReadonlyMap<string, HighlightToken[]>;

/** The key of an item for the player: the step that adds it, and its id. */
export const itemKey = (step: string, id: string) => `${step}/${id}`;

/**
 * Highlights the code of `recording`, and names the languages that the highlighter does not know.
 * `highlight` returns the words of each line, and the language it took.
 */
export async function colorCode(
  recording: Recording,
  highlight: (
    code: string,
    lang: string,
  ) => Promise<{ language: string; lines: { tokens: HighlightToken[] }[] }>,
): Promise<{ colors: CodeColors; unknown: string[] }> {
  const colors = new Map<string, HighlightToken[]>();
  const unknown = new Set<string>();
  for (const [step, { items }] of Object.entries(recording.steps))
    for (const { lang, lines } of blocksOf(items)) {
      const result = await highlight(lines.map(({ label }) => label).join("\n"), lang);
      if (result.language === "text" && !/^(te?xt|plain(text)?)$/i.test(lang)) unknown.add(lang);
      for (const [i, { id }] of lines.entries())
        colors.set(itemKey(step, id), result.lines[i]?.tokens ?? []);
    }
  return { colors, unknown: [...unknown] };
}

/** The blocks of code with a language that a step adds. */
function blocksOf(items: RecordedStep["items"]) {
  const blocks = new Map<string, { lang: string; lines: { id: string; label: string }[] }>();
  for (const item of items) {
    if (item.kind !== "code" || !item.lang) continue;
    const { id, label, lang } = item;
    const block = id.slice(0, id.lastIndexOf(":"));
    const known = blocks.get(block) ?? { lang, lines: [] };
    known.lines.push({ id, label });
    blocks.set(block, known);
  }
  return [...blocks.values()];
}
