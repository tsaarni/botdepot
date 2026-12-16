/** `hasOpenOverlay`, whether something covers the page and so owns the keyboard. */

const OVERLAY =
  '.file-drawer[data-expanded="true"], .sessions-nav, [role="dialog"], [role="menu"], [role="listbox"]';

/**
 * True while the expanded file drawer, the sessions drawer, a dialog, a menu, or a listbox is
 * open; page-wide key handlers leave keys alone then.
 */
export function hasOpenOverlay(): boolean {
  return document.querySelector(OVERLAY) !== null;
}
