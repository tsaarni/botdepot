/** Context for attaching chat quotes, file lines, and diagram elements to the prompt and jumping back to them. */
import { createContext, useContext } from "react";
import type { PromptReference } from "../protocol/ws-ui.ts";

export interface PromptReferenceContextValue {
  /** Whether the session is live and accepts new references. */
  canAttach: boolean;
  /** Attach a reference chip to the composer, expand the dock, and focus the prompt. */
  attachReference: (ref: PromptReference) => void;
  /** Show the floating Quote pill at viewport coordinates `(left, top)` to attach `ref`. */
  offerReference?: (ref: PromptReference, anchor: { left: number; top: number }) => void;
  /**
   * Show what `ref` points to and flash it: a diagram element or message in the timeline, or
   * quoted lines in the file drawer.
   */
  jumpToReference: (ref: PromptReference) => void;
}

export const PromptReferenceContext = createContext<PromptReferenceContextValue | null>(null);

export function usePromptReferences(): PromptReferenceContextValue | null {
  return useContext(PromptReferenceContext);
}
