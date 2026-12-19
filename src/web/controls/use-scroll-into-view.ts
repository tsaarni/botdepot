/** `useScrollIntoView`, which keeps a list's active row visible as it changes. */
import { type RefObject, useLayoutEffect } from "react";

/**
 * Scroll the element with id `elementId` inside `containerRef` into view, by the least amount,
 * whenever the id changes; nothing while it is undefined.
 */
export function useScrollIntoView(
  containerRef: RefObject<HTMLElement | null>,
  elementId: string | undefined,
): void {
  useLayoutEffect(() => {
    if (elementId === undefined) return;
    containerRef.current
      ?.querySelector(`#${CSS.escape(elementId)}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [containerRef, elementId]);
}
