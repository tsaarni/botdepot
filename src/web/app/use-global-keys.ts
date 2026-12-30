/** Page-wide keys: opening and closing the sessions drawer, the list of files, and the search, and Escape to stop a running turn. */
import { type Dispatch, type SetStateAction, useEffect } from "react";
import { hasOpenOverlay, isModKey } from "../base/keys.ts";

/** Move focus back to the drawer button after the drawer closes. */
function focusDrawerToggle() {
  requestAnimationFrame(() => {
    document.querySelector<HTMLElement>(".masthead button[aria-expanded]")?.focus();
  });
}

/** Mod+Shift+E toggles the sessions drawer, and Escape closes it while it is open. */
export function useDrawerKeys(
  drawerOpen: boolean,
  setDrawerOpen: Dispatch<SetStateAction<boolean>>,
) {
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.altKey || !ev.shiftKey) return;
      if (!isModKey(ev) || ev.key.toLowerCase() !== "e") return;
      ev.preventDefault();
      setDrawerOpen((wasOpen) => {
        if (wasOpen) focusDrawerToggle();
        return !wasOpen;
      });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setDrawerOpen]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.key !== "Escape") return;
      ev.preventDefault();
      setDrawerOpen(false);
      focusDrawerToggle();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen, setDrawerOpen]);
}

/** With a session open, Mod+O shows and hides the list of its files. */
export function useFilesKey(hasSession: boolean, setOpen: Dispatch<SetStateAction<boolean>>) {
  useEffect(() => {
    if (!hasSession) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.altKey || ev.shiftKey) return;
      if (!isModKey(ev) || ev.key.toLowerCase() !== "o") return;
      ev.preventDefault();
      setOpen((wasOpen) => !wasOpen);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      setOpen(false);
    };
  }, [hasSession, setOpen]);
}

/** Mod+Shift+F opens the search. */
export function useSearchKey(open: () => void) {
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.altKey || !ev.shiftKey) return;
      if (!isModKey(ev) || ev.key.toLowerCase() !== "f") return;
      ev.preventDefault();
      open();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);
}

/**
 * While `running`, Escape calls `onCancel` when nothing else used it: no text field has focus, no
 * overlay is open, and no other handler (Dock, drawers, menus, permission cards) prevented the
 * default.
 */
export function useEscapeToCancel(running: boolean, onCancel: () => void) {
  useEffect(() => {
    if (!running) return;
    let timer: number | undefined;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey) return;
      if (
        ev.target instanceof Element &&
        ev.target.closest("input, textarea, select, [contenteditable]")
      ) {
        return;
      }
      if (hasOpenOverlay()) return;
      // Decide after every window listener has run, so their `preventDefault()` counts.
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!ev.defaultPrevented) onCancel();
      });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [running, onCancel]);
}
