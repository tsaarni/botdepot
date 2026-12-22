/** Quoting lines of the file drawer's source view: the selection, its Quote pill, and the Q key. */
import {
  type PointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";
import type { FileViewResponse, HighlightedLine } from "../../../protocol/rest-api.ts";
import type { PromptReference } from "../../../protocol/ws-ui.ts";
import type { CodeRange, FileTarget } from "../../../shared/file-links.ts";
import { isEditableTarget } from "../../base/keys.ts";
import { lineQuote, selectedCodeRange } from "./line-quote.ts";

const PILL_HEIGHT = 28;
const PILL_GAP = 6;
const PILL_HALF_WIDTH = 48;
/** Pill center when the reader selected without releasing over the body (keyboard or `Q`). */
const PILL_DEFAULT_X = 140;

/** `L12`, `L12–14`, or with columns `L12:5–20` and `L12:5–14:3`. */
function selectionLabel({ startLine, endLine, startColumn, endColumn }: CodeRange): string {
  if (startColumn !== undefined && endColumn !== undefined) {
    return startLine === endLine
      ? `L${startLine}:${startColumn}–${endColumn}`
      : `L${startLine}:${startColumn}–${endLine}:${endColumn}`;
  }
  return startLine === endLine ? `L${startLine}` : `L${startLine}–${endLine}`;
}

/**
 * The commit quoted lines come from: a diff's newer side (its older side for a deleted file), or
 * the revision the file is shown at; unset for the file on disk.
 */
function quotedRev(view: FileViewResponse, target: FileTarget): string | undefined {
  if (!view.diff) return target.rev;
  return view.diff.status === "deleted" ? view.diff.base.commit : view.diff.head?.commit;
}

/**
 * The lines or characters selected in the source view inside `bodyRef`, and the Quote pill over
 * them. Quoting needs `onQuote` and `sourceLines`; without either, nothing is selected and the
 * pill never shows. A new `place` clears the selection. `layoutKey` changes whenever the lines
 * move, as with wrapping or the drawer's width, so the pill is placed again.
 */
export function useQuoteSelection({
  onQuote,
  view,
  sourceLines,
  target,
  place,
  bodyRef,
  layoutKey,
}: {
  onQuote: ((ref: PromptReference) => void) | undefined;
  view: FileViewResponse | null;
  sourceLines: readonly HighlightedLine[] | undefined;
  target: FileTarget;
  place: string;
  bodyRef: RefObject<HTMLElement | null>;
  layoutKey: string;
}) {
  const canQuote = Boolean(onQuote && sourceLines);
  const [selection, setSelection] = useState<CodeRange | null>(null);
  /** Where the reader last released the pointer, in px from the left edge of the scrolled content. */
  const [releaseX, setReleaseX] = useState<number | null>(null);
  const [pill, setPill] = useState<{ top: number; left: number } | null>(null);
  const [shownPlace, setShownPlace] = useState(place);
  if (shownPlace !== place) {
    setShownPlace(place);
    setSelection(null);
    setReleaseX(null);
  }

  const quoteSelection = useCallback(() => {
    if (!onQuote || !view || !sourceLines || !selection) return;
    const ref = lineQuote(
      view.path,
      sourceLines,
      selection,
      target.sessionId,
      quotedRev(view, target),
    );
    if (!ref) return;
    onQuote(ref);
    window.getSelection()?.removeAllRanges();
    setSelection(null);
  }, [onQuote, view, sourceLines, selection, target]);

  // On release, text selected in the source view becomes the lines or exact characters Quote
  // sends, kept as a tint in place of the browser's selection. A plain click clears it.
  const snapTextSelection = (ev: PointerEvent) => {
    if (!canQuote || (ev.target instanceof Element && ev.target.closest(".quote-pill"))) return;
    const body = bodyRef.current;
    if (body) setReleaseX(ev.clientX - body.getBoundingClientRect().left + body.scrollLeft);
    if (ev.target instanceof Element && ev.target.closest("[data-line-gutter]")) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setSelection(null);
      return;
    }
    const range = sel.getRangeAt(0);
    if (!body?.contains(range.commonAncestorContainer)) return;
    const picked = selectedCodeRange(range);
    if (!picked) return;
    sel.removeAllRanges();
    setSelection(picked);
  };

  // Measure where the Quote pill goes: above the first selected line, or below the last one
  // when the selection starts at the top of the file, and within the visible width. Wrapping and
  // the pane's width move the lines, so they measure again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: layoutKey changes the layout measured here, and canQuote whether the lines are shown
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!canQuote || !selection || !body) {
      setPill(null);
      return;
    }
    const rowTop = (line: number) => {
      const row = body.querySelector<HTMLElement>(`[data-line="${line}"]`);
      if (!row) return null;
      return row.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
    };
    const firstRow = body.querySelector<HTMLElement>(`[data-line="${selection.startLine}"]`);
    const first = rowTop(selection.startLine);
    if (!firstRow || first === null) {
      setPill(null);
      return;
    }
    // The pill sits in the scrolled content: keep it in the visible part, and within the lines,
    // which are all as wide as the longest, so it never widens what scrolls after a wrap.
    const min = body.scrollLeft + PILL_HALF_WIDTH;
    const max =
      Math.min(body.scrollLeft + body.clientWidth, firstRow.offsetWidth) - PILL_HALF_WIDTH;
    const left = Math.min(Math.max(releaseX ?? PILL_DEFAULT_X, min), max);
    if (first >= PILL_HEIGHT + PILL_GAP) {
      setPill({ top: first - PILL_HEIGHT - PILL_GAP, left });
      return;
    }
    const lastRow = body.querySelector<HTMLElement>(`[data-line="${selection.endLine}"]`);
    const last = rowTop(selection.endLine) ?? first;
    setPill({ top: last + (lastRow?.offsetHeight ?? 0) + PILL_GAP, left });
  }, [canQuote, selection, releaseX, layoutKey, bodyRef]);

  // Q quotes the selected lines unless the reader is typing. It listens in the capture phase so
  // the Dock's type-to-focus does not take the key into the prompt first.
  useEffect(() => {
    if (!selection || !canQuote) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (
        ev.key.toLowerCase() !== "q" ||
        isEditableTarget(ev.target) ||
        ev.metaKey ||
        ev.ctrlKey ||
        ev.altKey
      )
        return;
      ev.preventDefault();
      ev.stopPropagation();
      quoteSelection();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [selection, canQuote, quoteSelection]);

  const clear = useCallback(() => {
    window.getSelection()?.removeAllRanges();
    setSelection(null);
  }, []);

  return {
    canQuote,
    selection: canQuote ? selection : null,
    /** Select whole lines, as a click or drag in the line gutter does. */
    select: setSelection,
    /** Drop the selection and the browser's text selection. */
    clear,
    snapTextSelection,
    quoteSelection,
    pill:
      canQuote && selection && pill
        ? { ...pill, title: `Quote ${selectionLabel(selection)} into the prompt (Q)` }
        : null,
  };
}
