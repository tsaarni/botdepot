/** The Quote pill a text selection or an `offerReference` call shows over the timeline or a document. */
import { type RefObject, useCallback, useEffect, useState } from "react";
import type { PromptReference } from "../../../protocol/ws-ui.ts";

interface PendingQuote {
  ref: PromptReference;
  top: number;
  left: number;
  clearSelection?: boolean;
}

/** Elements whose text starts a line of its own. */
const BLOCKS = "p, li, blockquote, pre, tr, h1, h2, h3, h4, h5, h6, div";

function isExcludedFromQuote(el: Element | null): boolean {
  if (!el) return true;
  return Boolean(
    el.closest(".message-meta, .turn-rail, .permission-card, button, svg, [data-no-quote]"),
  );
}

/**
 * Narrows a selection range to the text it covers inside `frame`, outside excluded chrome.
 * Dragging past a message's last sentence ends the selection in the meta row below it, so its
 * endpoints alone cannot decide quotability. Returns `null` when no quotable text is selected.
 */
function quotableRange(range: Range, frame: Element): Range | null {
  const common = range.commonAncestorContainer;
  // A TreeWalker never yields its root, so a selection inside one text node walks from its parent.
  const container = common.nodeType === Node.TEXT_NODE ? common.parentNode : common;
  const root = container && frame.contains(container) ? container : frame;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      if (!range.intersectsNode(node)) return NodeFilter.FILTER_REJECT;
      if (node instanceof Element) {
        return isExcludedFromQuote(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      }
      if (isExcludedFromQuote(node.parentElement)) return NodeFilter.FILTER_REJECT;
      return node.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const first = walker.nextNode();
  if (!first) return null;
  let last = first;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) last = node;
  const clipped = document.createRange();
  clipped.setStart(first, first === range.startContainer ? range.startOffset : 0);
  clipped.setEnd(
    last,
    last === range.endContainer ? range.endOffset : (last.textContent?.length ?? 0),
  );
  return clipped;
}

/** The text `range` covers, each block on its own line. */
function rangeText(range: Range): string {
  const root = range.commonAncestorContainer;
  if (root.nodeType === Node.TEXT_NODE) return range.toString();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let text = "";
  let block: Element | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node) || isExcludedFromQuote(node.parentElement)) continue;
    const value = node.nodeValue ?? "";
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : value.length;
    const own = node.parentElement?.closest(BLOCKS) ?? null;
    if (text && own !== block && !text.endsWith("\n")) text += "\n";
    block = own;
    text += value.slice(start, end);
  }
  return text;
}

/**
 * Track the Quote pill for text selected inside `frameRef`, or offered by a component through
 * `offerReference`. The pill goes away on Escape, a click elsewhere, or a scroll in `scrollerRef`.
 * With `canQuote` false nothing is offered and `pendingQuote` is null. `referenceOf` makes the
 * reference to the selected `text`, or null when it cannot be quoted; `attachReference` takes it
 * when the pill is pressed.
 */
export function useSelectionQuote({
  canQuote,
  referenceOf,
  attachReference,
  frameRef,
  scrollerRef,
}: {
  canQuote: boolean;
  referenceOf: (range: Range, text: string) => PromptReference | null;
  attachReference: ((ref: PromptReference) => void) | undefined;
  frameRef: RefObject<HTMLElement | null>;
  scrollerRef: RefObject<HTMLElement | null>;
}) {
  const [pendingQuote, setPendingQuote] = useState<PendingQuote | null>(null);

  const offerReference = useCallback(
    (ref: PromptReference, anchor: { left: number; top: number }) => {
      if (!canQuote) return;
      const top = Math.max(48, anchor.top - 36);
      const left = Math.min(Math.max(48, anchor.left), window.innerWidth - 48);
      setPendingQuote({ ref, top, left });
    },
    [canQuote],
  );

  useEffect(() => {
    // A pill offered before quoting stopped, as when an earlier conversation opened, must not
    // come back at its old place when quoting is possible again.
    if (!canQuote) {
      setPendingQuote(null);
      return;
    }
    const readSelection = () => {
      const frame = frameRef.current;
      const sel = window.getSelection();
      if (!frame || !sel || sel.isCollapsed || sel.rangeCount === 0) {
        setPendingQuote((prev) => (prev?.clearSelection ? null : prev));
        return;
      }
      const range = quotableRange(sel.getRangeAt(0), frame);
      const raw = range ? rangeText(range).trim() : "";
      const ref = range && raw ? referenceOf(range, raw) : null;
      if (!range || !ref) {
        setPendingQuote((prev) => (prev?.clearSelection ? null : prev));
        return;
      }
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setPendingQuote((prev) => (prev?.clearSelection ? null : prev));
        return;
      }
      const top = Math.max(48, rect.top - 36);
      const left = Math.min(Math.max(48, rect.left + rect.width / 2), window.innerWidth - 48);
      setPendingQuote({ ref, top, left, clearSelection: true });
    };
    const clearQuote = () => setPendingQuote(null);
    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest(".quote-pill")) return;
      setPendingQuote((prev) => (prev && !prev.clearSelection ? null : prev));
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPendingQuote(null);
    };
    const scroller = scrollerRef.current;
    document.addEventListener("selectionchange", readSelection);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onEscape);
    // Capture scroll events so horizontal scrolling inside a wide diagram also dismisses the pill.
    scroller?.addEventListener("scroll", clearQuote, { capture: true, passive: true });
    return () => {
      document.removeEventListener("selectionchange", readSelection);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onEscape);
      scroller?.removeEventListener("scroll", clearQuote, { capture: true });
    };
  }, [canQuote, referenceOf, frameRef, scrollerRef]);

  const attachPendingQuote = useCallback(() => {
    if (!pendingQuote || !attachReference) return;
    attachReference(pendingQuote.ref);
    if (pendingQuote.clearSelection) window.getSelection()?.removeAllRanges();
    setPendingQuote(null);
  }, [pendingQuote, attachReference]);

  const clearPendingQuote = useCallback(() => {
    if (pendingQuote?.clearSelection) window.getSelection()?.removeAllRanges();
    setPendingQuote(null);
  }, [pendingQuote]);

  return {
    pendingQuote: canQuote ? pendingQuote : null,
    offerReference,
    attachPendingQuote,
    clearPendingQuote,
  };
}
