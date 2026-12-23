/**
 * Word-level changes inside changed lines: pairs each removed line with the added line it most
 * likely became and marks the words that differ, as `change` on the highlighted tokens.
 */
import { diffWordsWithSpace } from "diff";
import type { HighlightToken } from "../../protocol/rest-api.ts";

type Change = "add" | "remove";

/** A diff line whose tokens get marked. */
interface TokenLine {
  tokens: HighlightToken[];
}

/** Pairs whose changed share of characters is above this get no marks: they are rewrites. */
const MAX_CHANGED_SHARE = 0.6;
/** A run of removed and added lines with more pairs to try than this is left unmarked. */
const MAX_PAIR_TRIES = 400;
/** Longer lines, such as minified code, are not compared: the word diff would block the server. */
const MAX_LINE_CHARS = 2000;
/** An unchanged stretch this short between two changes joins them, so marks read as phrases. */
const MAX_GAP = 2;

type Span = [start: number, end: number];

interface WordDiff {
  removed: Span[];
  added: Span[];
  share: number;
}

/**
 * Marks changed words in `lines`, in place: within each run of removed lines followed by added
 * lines, as `changeOf` tells them, each removed line pairs in order with the closest added line.
 * `skip` characters at each line's start, such as a `+` or `-` sign, are left out.
 */
export function markInlineChanges<T extends TokenLine>(
  lines: T[],
  changeOf: (line: T) => Change | undefined,
  skip = 0,
): void {
  const takeRun = (from: number, change: Change) => {
    let to = from;
    while (to < lines.length && changeOf(lines[to]) === change) to++;
    return lines.slice(from, to);
  };
  let i = 0;
  while (i < lines.length) {
    const removed = takeRun(i, "remove");
    const added = takeRun(i + removed.length, "add");
    i += removed.length + added.length || 1;
    if (removed.length === 0 || added.length === 0) continue;
    if (removed.length * added.length > MAX_PAIR_TRIES) continue;
    let next = 0;
    for (const old of removed) {
      const oldText = textOf(old).slice(skip);
      if (!comparable(oldText)) continue;
      let best: { at: number; diff: WordDiff } | undefined;
      for (let at = next; at < added.length; at++) {
        const newText = textOf(added[at]).slice(skip);
        if (!comparable(newText)) continue;
        const diff = wordDiff(oldText, newText);
        if (!best || diff.share < best.diff.share) best = { at, diff };
      }
      if (!best || best.diff.share > MAX_CHANGED_SHARE) continue;
      old.tokens = markTokens(old.tokens, shift(best.diff.removed, skip), "remove");
      const pair = added[best.at];
      pair.tokens = markTokens(pair.tokens, shift(best.diff.added, skip), "add");
      next = best.at + 1;
    }
  }
}

/**
 * Whether a line takes part in pairing: a blank line would pair with another blank line and take
 * the place of a real pair, and a very long one is too slow to compare.
 */
function comparable(text: string): boolean {
  return text.trim() !== "" && text.length <= MAX_LINE_CHARS;
}

function textOf(line: TokenLine): string {
  return line.tokens.map((t) => t.content).join("");
}

function shift(spans: Span[], by: number): Span[] {
  return spans.map(([start, end]) => [start + by, end + by]);
}

/** The changed spans on each side and the changed share of all characters, 0 to 1. */
function wordDiff(oldText: string, newText: string): WordDiff {
  const removed: Span[] = [];
  const added: Span[] = [];
  let oldAt = 0;
  let newAt = 0;
  for (const part of diffWordsWithSpace(oldText, newText)) {
    const length = part.value.length;
    if (part.removed) {
      addSpan(removed, oldAt, oldAt + length);
      oldAt += length;
    } else if (part.added) {
      addSpan(added, newAt, newAt + length);
      newAt += length;
    } else {
      oldAt += length;
      newAt += length;
    }
  }
  const total = oldText.length + newText.length;
  const changed = [...removed, ...added].reduce((sum, [start, end]) => sum + end - start, 0);
  return {
    removed: trimSpans(removed, oldText),
    added: trimSpans(added, newText),
    share: total === 0 ? 0 : changed / total,
  };
}

/** Spans without whitespace at their edges; a span of only whitespace stays as it is. */
function trimSpans(spans: Span[], text: string): Span[] {
  return spans.map(([start, end]) => {
    let s = start;
    let e = end;
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /\s/.test(text[e - 1])) e--;
    return s < e ? [s, e] : [start, end];
  });
}

/** Appends a span, joining it to the last one across a gap of at most `MAX_GAP` characters. */
function addSpan(spans: Span[], start: number, end: number): void {
  const last = spans.at(-1);
  if (last && start - last[1] <= MAX_GAP) last[1] = end;
  else spans.push([start, end]);
}

/** `tokens` split at the edges of `spans`, with the pieces inside them marked as `change`. */
function markTokens(tokens: HighlightToken[], spans: Span[], change: Change): HighlightToken[] {
  if (spans.length === 0) return tokens;
  const out: HighlightToken[] = [];
  let at = 0;
  for (const token of tokens) {
    const end = at + token.content.length;
    const cuts = [at, ...spans.flat().filter((c) => c > at && c < end), end];
    for (let k = 0; k + 1 < cuts.length; k++) {
      const piece = token.content.slice(cuts[k] - at, cuts[k + 1] - at);
      const inside = spans.some(([s, e]) => cuts[k] >= s && cuts[k] < e);
      out.push(inside ? { ...token, content: piece, change } : { ...token, content: piece });
    }
    at = end;
  }
  return out;
}
