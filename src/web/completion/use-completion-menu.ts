/** Hook for a completion menu's active row and dismissal, reset whenever its trigger changes. */
import { useState } from "react";
import { stepActive } from "./completion.ts";

/** The menu's state and how to change it. */
export interface CompletionMenuState {
  /** Rows exist for the current trigger and the user has not dismissed it. */
  open: boolean;
  /** The active row, or `-1` for none. */
  active: number;
  setActive: (index: number) => void;
  move: (step: 1 | -1) => void;
  /** Close the menu until the trigger changes; `key` dismisses another trigger instead. */
  dismiss: (key?: string | null) => void;
}

interface MenuNav {
  key: string | null;
  active: number;
  dismissed: string | null;
}

/**
 * `key` names the current trigger (`null` for none), `count` is the number of rows, and
 * `initialActive` is the active row for a new trigger: `0` to act on the first row, `-1` for none.
 */
export function useCompletionMenu(
  key: string | null,
  count: number,
  initialActive: 0 | -1,
  initiallyDismissed = false,
): CompletionMenuState {
  const [nav, setNav] = useState<MenuNav>({
    key,
    active: initialActive,
    dismissed: initiallyDismissed ? key : null,
  });
  const current = nav.key === key ? nav.active : initialActive;
  const active = count === 0 ? -1 : Math.min(current, count - 1);
  const open = key !== null && count > 0 && nav.dismissed !== key;
  return {
    open,
    active,
    setActive: (index) => setNav((n) => ({ ...n, key, active: index })),
    move: (step) => setNav((n) => ({ ...n, key, active: stepActive(active, count, step) })),
    dismiss: (dismissKey = key) => setNav((n) => ({ ...n, dismissed: dismissKey })),
  };
}
