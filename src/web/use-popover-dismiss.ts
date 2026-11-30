/** Closes an open popover on Escape or on a pointer press outside its root element. */
import { type RefObject, useEffect } from "react";

/**
 * While `open`, call `close` on a pointer press outside `rootRef`, or on Escape with `true` so the
 * caller can return focus to its trigger.
 */
export function usePopoverDismiss(
  open: boolean,
  rootRef: RefObject<HTMLElement | null>,
  close: (byEscape: boolean) => void,
): void {
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: PointerEvent) => {
      if (!rootRef.current?.contains(ev.target as Node)) close(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") close(true);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, rootRef, close]);
}
