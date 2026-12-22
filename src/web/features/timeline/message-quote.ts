/** The prompt reference to text selected in the timeline. */
import type { PromptReference } from "../../../protocol/ws-ui.ts";
import { clipQuote } from "../../data/prompt-references.ts";

type QuoteSource = Extract<PromptReference, { kind: "quote" }>["source"];

function parseQuoteSource(raw: string | undefined): QuoteSource {
  if (raw === "prompt" || raw === "thought" || raw === "tool") return raw;
  return "reply";
}

/**
 * A reference to `text`, selected as `range` in a timeline message. `isTeamTimeline` adds the
 * author and session of the quoted message, which only matter in a team chat.
 */
export function messageQuote(
  range: Range,
  text: string,
  isTeamTimeline: boolean,
): PromptReference | null {
  const start = range.startContainer;
  const anchor = start instanceof Element ? start : start.parentElement;
  if (!anchor) return null;
  const item = anchor.closest<HTMLElement>("[data-item-id]")?.dataset;
  const source = anchor.closest<HTMLElement>("[data-quote-source]")?.dataset.quoteSource;
  return {
    kind: "quote",
    text: clipQuote(text),
    source: parseQuoteSource(source),
    ...(item?.itemId ? { itemId: item.itemId } : {}),
    ...(isTeamTimeline && item?.fromAuthor ? { author: item.fromAuthor } : {}),
    ...(isTeamTimeline && item?.fromSessionId ? { fromSessionId: item.fromSessionId } : {}),
  };
}
