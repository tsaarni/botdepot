/** Text search over conversations: the prompts, replies, commands, and edited files of their timelines. */
import type { SearchHit, SearchKind } from "../../protocol/rest-api.ts";
import type { TimelineItem } from "../../protocol/ws-ui.ts";
import { replayConversation } from "./conversation-archive.ts";

/** The most hits listed for one conversation, the newest ones. */
const HIT_LIMIT = 10;
/** Characters of a hit's snippet, and how many of them come before the match. */
const SNIPPET_LENGTH = 240;
const SNIPPET_LEAD = 60;

/** What a search reads of a timeline item, on one line. */
export interface SearchText {
  itemId: string;
  kind: SearchKind;
  text: string;
  timestamp: number;
}

/** Splits a query into the words that a text must all have, in any order and case. */
export function searchWords(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

/** The texts of `items` to search, the newest first. A file that was edited often is there once. */
export function searchTexts(items: readonly TimelineItem[]): SearchText[] {
  const texts: SearchText[] = [];
  const files = new Set<string>();
  for (const item of items.toReversed()) {
    const add = (kind: SearchKind, text: string) => {
      if (text) texts.push({ itemId: item.id, kind, text, timestamp: item.timestamp });
    };
    if (item.kind === "user_message") add("prompt", oneLine(item.text));
    else if (item.kind === "agent_message") add("reply", oneLine(withoutMarkup(item.text)));
    else if (item.kind === "tool_call") {
      const { command, content = [], status } = item.toolCall;
      if (command) add("command", oneLine(command));
      if (status !== "completed") continue;
      for (const part of content) {
        if (part.type !== "diff" || files.has(part.path)) continue;
        files.add(part.path);
        add("file", part.path);
      }
    }
  }
  return texts;
}

/** The newest of `texts` that have all `words`, and how many there are. */
export function findHits(
  texts: readonly SearchText[],
  words: readonly string[],
): { hits: SearchHit[]; total: number } {
  const found = texts.filter(({ text }) => {
    const lower = text.toLowerCase();
    return words.every((word) => lower.includes(word));
  });
  const hits = found.slice(0, HIT_LIMIT).map(({ text, ...rest }) => ({
    ...rest,
    snippet: snippetOf(text, words),
  }));
  return { hits, total: found.length };
}

/** The part of `text` around the first place that has a word, cut at spaces. */
function snippetOf(text: string, words: readonly string[]): string {
  const lower = text.toLowerCase();
  const phrase = lower.indexOf(words.join(" "));
  const match = phrase >= 0 ? phrase : Math.min(...words.map((word) => lower.indexOf(word)));
  const from = match <= SNIPPET_LEAD ? 0 : text.lastIndexOf(" ", match - SNIPPET_LEAD) + 1;
  // A long word, such as a path, may start far before the match.
  const start = match - from > 2 * SNIPPET_LEAD ? match - SNIPPET_LEAD : from;
  const end = start + SNIPPET_LENGTH;
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** Markdown without the marks that do not show, so that text matches as it is read. */
function withoutMarkup(text: string): string {
  return text
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/\*\*|__|`+/g, "")
    .replace(/^\s*(?:#+|>|[-*+])\s+/gm, "");
}

/** The texts of the earlier conversation `id` to search, from its log; undefined when it cannot be read. */
export function earlierSearchTexts(sessionId: string, id: string): SearchText[] | undefined {
  const conversation = replayConversation(sessionId, id);
  return conversation && searchTexts(conversation.items);
}
