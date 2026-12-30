/** Quoting from the rendered document in the file drawer: selected text, sections, and figures. */
import { type RefObject, useCallback, useEffect, useMemo } from "react";
import type { PromptReference } from "../../../protocol/ws-ui.ts";
import { isEditableTarget } from "../../base/keys.ts";
import type { DocumentContextValue } from "../../data/files/document-context.ts";
import type { PromptReferenceContextValue } from "../../data/prompt-references.ts";
import { useSelectionQuote } from "../../views/quoting/use-selection-quote.ts";
import { type QuotedFile, sectionQuote, selectedTextQuote } from "./document-quote.ts";

/** The document shown in the drawer. */
export interface ShownDocument extends QuotedFile {
  totalLines: number;
}

/**
 * The contexts a rendered `document` needs, and the Quote pill over `bodyRef`. Without `onQuote`
 * or a document nothing can be quoted. `Q` quotes what the pill offers and `Esc` drops it.
 */
export function useDocumentQuote({
  document,
  onQuote,
  bodyRef,
}: {
  document: ShownDocument | null;
  onQuote: ((ref: PromptReference) => void) | undefined;
  bodyRef: RefObject<HTMLElement | null>;
}) {
  const canQuote = Boolean(onQuote && document);
  const path = document?.path;
  const rev = document?.rev;
  const sessionId = document?.sessionId;
  const artifactId = document?.artifactId;
  const totalLines = document?.totalLines ?? 0;

  const quoted = useMemo<QuotedFile | null>(
    () =>
      path === undefined
        ? null
        : {
            path,
            ...(rev ? { rev } : {}),
            ...(sessionId ? { sessionId } : {}),
            ...(artifactId ? { artifactId } : {}),
          },
    [path, rev, sessionId, artifactId],
  );
  const referenceOf = useCallback(
    (range: Range, text: string) => (quoted ? selectedTextQuote(quoted, range, text) : null),
    [quoted],
  );
  const attachReference = useCallback((ref: PromptReference) => onQuote?.(ref), [onQuote]);
  const { pendingQuote, offerReference, attachPendingQuote, clearPendingQuote } = useSelectionQuote(
    { canQuote, referenceOf, attachReference, frameRef: bodyRef, scrollerRef: bodyRef },
  );

  const documentContext = useMemo<DocumentContextValue | null>(() => {
    if (!quoted) return null;
    const quoteSection = (el: HTMLElement) => {
      const ref = sectionQuote(quoted, el, el.textContent?.trim() ?? "", totalLines);
      if (ref) attachReference(ref);
    };
    return { ...quoted, ...(canQuote ? { quoteSection } : {}) };
  }, [quoted, canQuote, totalLines, attachReference]);

  const referenceContext = useMemo<PromptReferenceContextValue>(
    () => ({ canAttach: canQuote, attachReference, offerReference, jumpToReference: () => {} }),
    [canQuote, attachReference, offerReference],
  );

  // In the capture phase, so the Dock does not take `Q` into the prompt and the drawer does not
  // close on the `Esc` that drops the pill.
  const hasPending = pendingQuote !== null;
  useEffect(() => {
    if (!hasPending) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (ev.key.toLowerCase() === "q" && !isEditableTarget(ev.target)) attachPendingQuote();
      else if (ev.key === "Escape") clearPendingQuote();
      else return;
      ev.preventDefault();
      ev.stopPropagation();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [hasPending, attachPendingQuote, clearPendingQuote]);

  return { documentContext, referenceContext, pendingQuote, attachPendingQuote };
}
