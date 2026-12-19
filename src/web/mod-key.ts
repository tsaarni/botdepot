/** The platform's command modifier: ⌘ on Apple devices, Ctrl elsewhere. */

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
