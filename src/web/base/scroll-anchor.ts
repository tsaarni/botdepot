/**
 * A place in the timeline kept by turn rather than by scroll offset: turns that render on arrival
 * under `content-visibility: auto` change the timeline's height, but not where a turn starts
 * relative to its own content.
 */

export interface ScrollAnchor {
  turnId: string;
  /** How far the top of the viewport was below the top of that turn, in px. */
  offset: number;
}

/** The turn element with `turnId` in the timeline scroller. */
export function turnElement(scroller: HTMLElement, turnId: string): HTMLElement | null {
  return scroller.querySelector(`[data-turn-id="${CSS.escape(turnId)}"]`);
}

/**
 * The last turn that starts at or above the top of the viewport, and how far into it the
 * viewport starts. Above the first turn, the offset to it is negative.
 */
export function readScrollAnchor(scroller: HTMLElement): ScrollAnchor | null {
  const top = scroller.getBoundingClientRect().top;
  let found: ScrollAnchor | null = null;
  for (const el of scroller.querySelectorAll<HTMLElement>("[data-turn-id]")) {
    const turnTop = el.getBoundingClientRect().top;
    if (turnTop - top > 1 && found) break;
    found = { turnId: el.dataset.turnId ?? "", offset: top - turnTop };
    if (turnTop - top > 1) break;
  }
  return found;
}

/** How far, in px, the scroller is from showing `anchor` at the top; null when the turn is gone. */
export function anchorDistance(scroller: HTMLElement, anchor: ScrollAnchor): number | null {
  const turn = turnElement(scroller, anchor.turnId);
  if (!turn) return null;
  return turn.getBoundingClientRect().top + anchor.offset - scroller.getBoundingClientRect().top;
}

/**
 * Scroll to `anchor`, then again over the next two frames, since turns rendered on arrival change
 * the height above it. Returns false when the turn is gone.
 */
export function scrollToAnchor(scroller: HTMLElement, anchor: ScrollAnchor): boolean {
  const settle = (frames: number) => {
    const distance = anchorDistance(scroller, anchor);
    if (distance === null) return false;
    scroller.scrollTop += distance;
    if (frames > 0) requestAnimationFrame(() => settle(frames - 1));
    return true;
  };
  return settle(2);
}
