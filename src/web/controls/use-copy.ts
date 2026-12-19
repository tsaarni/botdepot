/** `useCopy`, copy to the clipboard with a short-lived "copied" flag for the control that did it. */
import { useCallback, useEffect, useRef, useState } from "react";

const COPIED_MS = 1500;

/**
 * Returns whether text was just copied and a `copy` function; each copy restarts the flag's
 * timer. Plain HTTP on a network address has no clipboard API: `copy` then does nothing.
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
