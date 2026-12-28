/** `useCopy`, copy to the clipboard with a short-lived "copied" flag for the control that did it. */
import { useCallback, useEffect, useRef, useState } from "react";

/** How long a copy control says so, in ms. */
export const COPIED_MS = 1500;

/**
 * Whether the page may write the clipboard. Browsers allow it only over HTTPS or on localhost, so
 * plain HTTP on a network address cannot copy: copy controls are then disabled.
 */
export const canCopy = typeof navigator !== "undefined" && Boolean(navigator.clipboard);

/** A copy control's tooltip: "Copied" right after a copy, why it is disabled, or `label`. */
export function copyLabel(copied: boolean, label: string): string {
  if (!canCopy) return "Copy needs HTTPS or localhost";
  return copied ? "Copied" : label;
}

/**
 * Returns whether text was just copied and a `copy` function; each copy restarts the flag's
 * timer. Without `canCopy`, `copy` does nothing.
 */
export function useCopy(): [copied: boolean, copy: (text: string) => void] {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = useCallback((text: string) => {
    void navigator.clipboard?.writeText(text).then(
      () => {
        window.clearTimeout(timer.current);
        setCopied(true);
        timer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
      },
      () => {},
    );
  }, []);
  return [copied, copy];
}
