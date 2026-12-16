/** The platform's command modifier: ⌘ on Apple devices, Ctrl elsewhere. */

export const IS_APPLE =
  typeof navigator !== "undefined" && /mac|iphone|ipad/i.test(navigator.platform);

/** The modifier's key label, `⌘` or `Ctrl`. */
export const MOD_LABEL = IS_APPLE ? "⌘" : "Ctrl";

/** Whether the command modifier is held without the other one of ⌘ and Ctrl. */
export function isModKey(e: { metaKey: boolean; ctrlKey: boolean }, apple = IS_APPLE): boolean {
  return apple ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}
