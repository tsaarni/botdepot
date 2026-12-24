/**
 * Words that stay the same in a changed line: pairs each removed line with the added line it most
 * likely became, and marks the text both have as `kept` on the highlighted tokens.
 */
import { diffWordsWithSpace } from "diff";
import type { HighlightToken } from "../../protocol/rest-api.ts";

type Change = "add" | "remove";

/** A diff line whose tokens get marked. */
interface TokenLine {
  tokens: HighlightToken[];
}

/** Lines pair when at most this share of their characters changed. */
const MAX_CHANGED_SHARE = 0.6;
/** They also pair when this share of the shorter line is kept, however much the other one adds. */
const MIN_KEPT_SHARE = 0.6;
/** Characters the shorter line must keep for that, so `}` or `import {` does not pair with any line. */
const MIN_KEPT_CHARS = 8;
/** A run of removed and added lines with more pairs to try than this is not paired. */
const MAX_PAIR_TRIES = 400;
/** Longer lines, such as minified code, are not compared: the word diff would block the server. */
const MAX_LINE_CHARS = 2000;
/** An unchanged stretch this short between two changes joins them, so marks read as phrases. */
const MAX_GAP = 2;

type Span = [start: number, end: number];

interface WordDiff {
  /** The changed spans of each line. */
  removed: Span[];
  added: Span[];
  /** The changed share of both lines' characters, 0 to 1. */
  share: number;
  /** Whether the lines have enough in common for one to have become the other. */
  related: boolean;
}

/**
 * Marks the kept text in `lines`, in place: within each run of removed lines followed by added
 * lines, as `changeOf` tells them, each removed line pairs in order with the closest added line.
 * Lines without a pair get no marks.
 */
export function markKeptText<T extends TokenLine>(
  lines: T[],
  changeOf: (line: T) => Change | undefined,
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
      const oldText = textOf(old);
      if (!comparable(oldText)) continue;
      let best: { at: number; diff: WordDiff } | undefined;
      for (let at = next; at < added.length; at++) {
        const newText = textOf(added[at]);
        if (!comparable(newText)) continue;
        const diff = wordDiff(oldText, newText);
        if (!best || diff.share < best.diff.share) best = { at, diff };
      }
      if (!best?.diff.related) continue;
      old.tokens = markKept(old.tokens, best.diff.removed);
      const pair = added[best.at];
      pair.tokens = markKept(pair.tokens, best.diff.added);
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

/** Compares two lines word by word. Whitespace does not count towards how much they have in common. */
function wordDiff(oldText: string, newText: string): WordDiff {
  const removed: Span[] = [];
  const added: Span[] = [];
  let oldAt = 0;
  let newAt = 0;
  let kept = 0;
  for (const part of diffWordsWithSpace(oldText, newText)) {
    const length = part.value.length;
    if (part.removed) {
      addSpan(removed, oldAt, oldAt + length);
      oldAt += length;
    } else if (part.added) {
      addSpan(added, newAt, newAt + length);
      newAt += length;
    } else {
      kept += visibleLength(part.value);
      oldAt += length;
      newAt += length;
    }
  }
  const oldLength = visibleLength(oldText);
  const newLength = visibleLength(newText);
  const share = 1 - (2 * kept) / (oldLength + newLength);
  const keepsShorter =
    kept >= MIN_KEPT_CHARS && kept >= MIN_KEPT_SHARE * Math.min(oldLength, newLength);
  return {
    removed: trimSpans(removed, oldText),
    added: trimSpans(added, newText),
    share,
    related: share <= MAX_CHANGED_SHARE || keepsShorter,
  };
}

function visibleLength(text: string): number {
  return text.replace(/\s/g, "").length;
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

/** `tokens` split at the edges of the `changed` spans, with the pieces outside them marked as kept. */
function markKept(tokens: HighlightToken[], changed: Span[]): HighlightToken[] {
  const out: HighlightToken[] = [];
  let at = 0;
  for (const token of tokens) {
    const end = at + token.content.length;
    const cuts = [at, ...changed.flat().filter((c) => c > at && c < end), end];
    for (let k = 0; k + 1 < cuts.length; k++) {
      const content = token.content.slice(cuts[k] - at, cuts[k + 1] - at);
      const isChanged = changed.some(([s, e]) => cuts[k] >= s && cuts[k] < e);
      out.push(isChanged ? { ...token, content } : { ...token, content, kept: true });
    }
    at = end;
  }
  return out;
}
