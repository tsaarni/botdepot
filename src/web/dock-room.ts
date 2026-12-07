/**
 * Pure model of the room the timeline keeps below its last item for the dock that lies over it.
 * The room is the height the dock covers. When the dock grows, the timeline scrolls up only as far
 * as the newly covered content needs ("lift"). When it shrinks or closes, the lift is given back,
 * so the text returns to where it was. Sending a prompt drops the lift: the reply now holds the
 * reader's place, so closing the dock later does not scroll back to text from before the send.
 */

export interface DockRoom {
  /** The height the dock covers now, which is also the room kept below the last item, in px. */
  cover: number;
  /** How far growing the dock has scrolled the timeline since it last closed or sent, in px. */
  lift: number;
}

export const initialDockRoom: DockRoom = { cover: 0, lift: 0 };

/** Where the content and the viewport end, in px from the top of the viewport. */
export interface DockView {
  /** The bottom of the last item plus the margin kept below it. */
  contentBottom: number;
  viewBottom: number;
}

/** Why the cover changed: `open` while the dock is open (it grows or shrinks), `back` when it closes. */
export type CoverChange = "open" | "back";

/**
 * The dock now covers `cover` px. Returns the new state and how far to scroll the timeline:
 * positive scrolls down (the text moves up), negative gives back an earlier lift. Apply a positive
 * shift after publishing the new room and a negative one before, so the browser never clamps it.
 */
export function coverChanged(
  state: DockRoom,
  cover: number,
  view: DockView,
  change: CoverChange,
): { state: DockRoom; shift: number } {
  if (cover > state.cover) {
    const seenBottom = Math.min(view.contentBottom, view.viewBottom - state.cover);
    // Only an open dock lifts; the first measure is the rest state and never scrolls, or it would
    // move a timeline that has just restored the reader's place.
    if (change === "back") return { state: { cover, lift: 0 }, shift: 0 };
    const shift = Math.max(0, seenBottom - (view.viewBottom - cover));
    return { state: { cover, lift: state.lift + shift }, shift };
  }
  // Give back no more than the dock shrank: a request card can keep a closed dock tall.
  const giveBack = Math.min(state.lift, state.cover - cover);
  return { state: { cover, lift: state.lift - giveBack }, shift: giveBack === 0 ? 0 : -giveBack };
}

/** A prompt was sent from the open dock: keep the room, but forget the lift. */
export function promptSent(state: DockRoom): DockRoom {
  return state.lift === 0 ? state : { ...state, lift: 0 };
}
