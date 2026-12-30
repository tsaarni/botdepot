/**
 * Prompt references: their identity, where two with the same content are the same reference, the
 * length of the text they quote, and the context for attaching them and jumping back to them.
 */

import { createContext, useContext } from "react";
import type { PromptReference } from "../../protocol/ws-ui.ts";

/** The most characters a quote holds; longer text is cut and marked. */
const MAX_QUOTE_CHARS = 4000;
const CLIPPED_MARK = "… (truncated)";

/** `text` cut to the length a quote holds, marked when it was cut. */
export function clipQuote(text: string): string {
  return text.length > MAX_QUOTE_CHARS ? `${text.slice(0, MAX_QUOTE_CHARS)}${CLIPPED_MARK}` : text;
}

/** A quote's text without the mark `clipQuote` adds, to find it where it was quoted from. */
export function unclipQuote(text: string): string {
  return text.endsWith(CLIPPED_MARK) ? text.slice(0, -CLIPPED_MARK.length) : text;
}

/** Tells files apart: by session, path, and revision, or by artifact for a submitted file. */
function fileKey(
  file: { path: string; rev?: string; artifactId?: string },
  fromSessionId?: string,
): string {
  return `${fromSessionId ?? ""}:${file.artifactId ? `artifact:${file.artifactId}` : file.path}@${file.rev ?? ""}`;
}

/** A key that is equal for references with the same content, and for all context, or all errors, of one page. */
export function referenceKey(ref: PromptReference): string {
  switch (ref.kind) {
    case "page-context":
      return `page-${ref.errors ? "errors" : "context"}:${ref.fromSessionId ?? ""}:${ref.artifactId}`;
    case "quote":
      return `quote:${ref.itemId ?? ""}:${ref.text}`;
    case "lines":
      if (ref.rendered) {
        return `rendered:${fileKey(ref, ref.fromSessionId)}:${ref.startLine}:${ref.text}`;
      }
      return `lines:${fileKey(ref, ref.fromSessionId)}:${ref.startLine}:${ref.startColumn ?? ""}-${ref.endLine}:${ref.endColumn ?? ""}`;
    case "diagram":
      return `diagram:${ref.file ? fileKey(ref.file, ref.fromSessionId) : (ref.fromSessionId ?? "")}:${ref.diagramId}:${ref.elementId ?? ""}`;
  }
}

/**
 * `first` followed by the references of `second` that `first` does not already hold. New
 * context of a page takes the place of its earlier one.
 */
export function mergeReferences(
  first: readonly PromptReference[],
  second: readonly PromptReference[],
): PromptReference[] {
  return [...new Map([...first, ...second].map((ref) => [referenceKey(ref), ref])).values()];
}

export interface PromptReferenceContextValue {
  /** Whether the session is live and accepts new references. */
  canAttach: boolean;
  /** Attach a reference chip to the composer, expand the dock, and focus the prompt. */
  attachReference: (ref: PromptReference) => void;
  /** Show the floating Quote pill at viewport coordinates `(left, top)` to attach `ref`. */
  offerReference?: (ref: PromptReference, anchor: { left: number; top: number }) => void;
  /**
   * Show what `ref` points to: a diagram element or message in the timeline, which flashes, or
   * quoted lines or a page that gave context in the file drawer.
   */
  jumpToReference: (ref: PromptReference) => void;
}

export const PromptReferenceContext = createContext<PromptReferenceContextValue | null>(null);

export function usePromptReferences(): PromptReferenceContextValue | null {
  return useContext(PromptReferenceContext);
}
