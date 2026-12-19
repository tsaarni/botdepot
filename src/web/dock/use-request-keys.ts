/** Window key handling for the request card in the Dock, decided by `requestKeyAction`. */

import { useEffect, useEffectEvent } from "react";
import { IS_APPLE } from "../mod-key.ts";
import { hasOpenOverlay } from "../open-overlay.ts";
import {
  type RequestCardKind,
  type RequestKeyAction,
  type RequestKeyFocus,
  requestKeyAction,
} from "./request-keys.ts";

const CONTROL = "button, a, input, textarea, select, [contenteditable]";
const TEXT_INPUT_TYPES = /^(text|search|email|url|tel|password|number|date|datetime-local|time)$/;

/** Classifies where a key event lands for `requestKeyAction`. */
function keyFocus(target: EventTarget | null): RequestKeyFocus {
  if (hasOpenOverlay()) return "overlay";
  if (!(target instanceof Element)) return "page";
  const inCard = target.closest("[data-request-card]") !== null;
  const control = target.closest(CONTROL);
  if (!inCard) return control ? "outside" : "page";
  if (target.closest('[role="radio"]')) return "choice";
  if (!control) return "page";
  const isField =
    (control instanceof HTMLInputElement && TEXT_INPUT_TYPES.test(control.type)) ||
    control instanceof HTMLTextAreaElement ||
    control instanceof HTMLSelectElement ||
    (control instanceof HTMLElement && control.isContentEditable);
  return isField ? "field" : "control";
}

/**
 * While mounted, runs `onAction` for the keys the request card answers (see `requestKeyAction`)
 * and prevents their default. Mount it in one card at a time. While `enabled` is false, it leaves
 * every key alone.
 */
export function useRequestKeys(
  kind: RequestCardKind,
  onAction: (action: RequestKeyAction) => void,
  enabled = true,
): void {
  const act = useEffectEvent(onAction);
  useEffect(() => {
    if (!enabled) return;
    function onKeyDown(e: KeyboardEvent) {
      const action = requestKeyAction(e, keyFocus(e.target), kind, IS_APPLE);
      if (!action) return;
      e.preventDefault();
      act(action);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [kind, enabled]);
}
