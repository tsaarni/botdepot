/** Pure key handling for the request card in the Dock: which key answers, moves, or is left alone. */

export interface RequestKeyEvent {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing: boolean;
  defaultPrevented: boolean;
}

/**
 * Where the key lands. `page`: no control has focus. `outside`: a field or control outside the
 * card, such as the composer. `overlay`: an open menu, dialog, listbox, drawer, or sessions nav.
 * `field`, `control`, and `choice` are inside the card: an editable field, any other control, and
 * a single-choice row (`role="radio"`).
 */
export type RequestKeyFocus = "page" | "outside" | "overlay" | "field" | "control" | "choice";

/**
 * The kind of card: a permission, a single-choice question, a form, a URL question, or the card
 * that launches an ended session's agent again.
 */
export type RequestCardKind = "permission" | "choice" | "form" | "url" | "launch";

export type RequestKeyAction =
  | { type: "accept" }
  | { type: "dismiss" }
  | { type: "submit" }
  | { type: "pick"; index: number }
  | { type: "move"; delta: 1 | -1 };

/**
 * The action for a key, or null to leave it to the browser and other handlers. Enter accepts from
 * the page (and on a choice row), so a focused button keeps its own activation. Escape dismisses
 * unless focus is in a field. Cmd/Ctrl+Enter submits a form from inside the card or the page.
 * Number keys and arrows act on single-choice rows. Nothing acts from the composer or an overlay.
 */
export function requestKeyAction(
  event: RequestKeyEvent,
  focus: RequestKeyFocus,
  kind: RequestCardKind,
  isMac: boolean,
): RequestKeyAction | null {
  if (event.defaultPrevented || event.isComposing || focus === "outside" || focus === "overlay") {
    return null;
  }
  const mod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (event.key === "Enter" && mod && !event.altKey && !event.shiftKey) {
    return kind === "form" ? { type: "submit" } : null;
  }
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return null;
  if (kind === "launch") {
    return event.key === "Enter" && focus === "page" ? { type: "accept" } : null;
  }
  const onPageOrChoice = focus === "page" || focus === "choice";
  switch (event.key) {
    case "Enter":
      return onPageOrChoice && (kind === "permission" || kind === "choice")
        ? { type: "accept" }
        : null;
    case "Escape":
      return focus === "field" ? null : { type: "dismiss" };
    case "ArrowDown":
    case "ArrowUp":
      return onPageOrChoice && kind === "choice"
        ? { type: "move", delta: event.key === "ArrowDown" ? 1 : -1 }
        : null;
  }
  if (onPageOrChoice && kind === "choice" && /^[1-9]$/.test(event.key)) {
    return { type: "pick", index: Number(event.key) - 1 };
  }
  return null;
}
