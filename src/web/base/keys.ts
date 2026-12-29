/**
 * Keyboard helpers: the platform's command modifier, list movement keys, and whether a key belongs
 * to a text field or an open overlay instead of the page.
 */

export const IS_APPLE =
  typeof navigator !== "undefined" && /mac|iphone|ipad/i.test(navigator.platform);

/** The modifier's key label, `⌘` or `Ctrl`. */
export const MOD_LABEL = IS_APPLE ? "⌘" : "Ctrl";

/**
 * A shortcut of the command modifier, with Shift when `shift`, and `key`, as the platform writes
 * it: `⌘⇧E` on Apple devices, `Ctrl+Shift+E` elsewhere.
 */
export function modShortcut(key: string, { shift = false }: { shift?: boolean } = {}): string {
  return IS_APPLE ? `⌘${shift ? "⇧" : ""}${key}` : `Ctrl+${shift ? "Shift+" : ""}${key}`;
}

/** Whether the command modifier is held without the other one of ⌘ and Ctrl. */
export function isModKey(e: { metaKey: boolean; ctrlKey: boolean }, apple = IS_APPLE): boolean {
  return apple ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

/**
 * The index `key` moves to from `current` among `count` items, wrapping at the ends; from no item
 * (`current < 0`), forward starts at the first and back at the last. Undefined for other keys.
 * `axis` picks which arrows move: Up/Down, Left/Right, or both.
 */
export function stepIndex(
  key: string,
  current: number,
  count: number,
  axis: "vertical" | "horizontal" | "both" = "vertical",
): number | undefined {
  if (count === 0) return undefined;
  const forward =
    axis === "horizontal"
      ? ["ArrowRight"]
      : axis === "both"
        ? ["ArrowDown", "ArrowRight"]
        : ["ArrowDown"];
  const back =
    axis === "horizontal"
      ? ["ArrowLeft"]
      : axis === "both"
        ? ["ArrowUp", "ArrowLeft"]
        : ["ArrowUp"];
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (forward.includes(key)) return wrapStep(current, count, 1);
  if (back.includes(key)) return wrapStep(current, count, -1);
  return undefined;
}

/**
 * The index one `step` from `current` among `count` items, wrapping at the ends; from no item
 * (`current < 0`), forward starts at the first and back at the last. `-1` when there are none.
 */
export function wrapStep(current: number, count: number, step: 1 | -1): number {
  if (count === 0) return -1;
  if (current < 0) return step === 1 ? 0 : count - 1;
  return (current + step + count) % count;
}

/**
 * Moves focus among `items` for a vertical list key, scrolling the item into view when `scroll`.
 * Returns whether the key moved focus; the caller then prevents its default.
 */
export function focusStep(key: string, items: HTMLElement[], scroll = false): boolean {
  const next = stepIndex(key, items.indexOf(document.activeElement as HTMLElement), items.length);
  if (next === undefined) return false;
  items[next].focus();
  if (scroll) items[next].scrollIntoView({ block: "nearest" });
  return true;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
  );
}

const OVERLAY =
  '.file-drawer[data-expanded="true"], .sessions-nav, dialog[open], [role="dialog"], [role="menu"], [role="listbox"]';

/**
 * True while the expanded file drawer, the sessions drawer, a dialog, a menu, or a listbox is
 * open; page-wide key handlers leave keys alone then.
 */
export function hasOpenOverlay(): boolean {
  return document.querySelector(OVERLAY) !== null;
}
