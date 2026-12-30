/** Back and forward through the places opened in a session's file viewer. */
import {
  type FileTarget,
  sameCodeRange,
  sameFile,
  targetRange,
} from "../../../shared/file-links.ts";

/** Places before and after the open one; `back` ends with the most recent. */
export interface FileHistory {
  back: FileTarget[];
  forward: FileTarget[];
}

/** The open place and its history after a move. */
export interface FileHistoryStep {
  openFile: FileTarget;
  fileHistory: FileHistory;
}

/** How many places each direction keeps; the oldest drop off. */
const LIMIT = 50;

const EMPTY: FileHistory = { back: [], forward: [] };

/** Whether two targets show the same place: same file and revision, lines, characters, and anchor. */
function samePlace(a: FileTarget, b: FileTarget): boolean {
  if (!sameFile(a, b)) return false;
  if (a.anchor !== b.anchor || a.find?.text !== b.find?.text) return false;
  const ra = targetRange(a);
  const rb = targetRange(b);
  return ra && rb ? sameCodeRange(ra, rb) : ra === rb;
}

/**
 * Open `next`, pushing the open place onto the back list and clearing forward. Reopening the
 * same place replaces it without a new entry. In a closed viewer (no `current`), reopening the place
 * closed last takes it off the history again.
 */
export function openPlace(
  current: FileTarget | undefined,
  history: FileHistory | undefined,
  next: FileTarget,
): FileHistoryStep {
  const { back, forward } = history ?? EMPTY;
  if (current ? samePlace(current, next) : back.length === 0) {
    // A new object, so that the viewer goes there again.
    return { openFile: { ...next }, fileHistory: { back, forward } };
  }
  if (!current) {
    const closed = back.at(-1);
    const fileHistory =
      closed && samePlace(closed, next)
        ? { back: back.slice(0, -1), forward }
        : { back, forward: [] };
    return { openFile: next, fileHistory };
  }
  return { openFile: next, fileHistory: { back: [...back, current].slice(-LIMIT), forward: [] } };
}

/** The history once the viewer is closed: the closed place is the latest one, to open again. */
export function closePlace(current: FileTarget, history: FileHistory | undefined): FileHistory {
  const { back, forward } = history ?? EMPTY;
  return { back: [...back, current].slice(-LIMIT), forward };
}

/** The step back to the previous place, or `null` when there is none. */
export function stepBack(
  current: FileTarget,
  history: FileHistory | undefined,
): FileHistoryStep | null {
  const previous = history?.back.at(-1);
  if (!history || !previous) return null;
  return {
    openFile: previous,
    fileHistory: {
      back: history.back.slice(0, -1),
      forward: [current, ...history.forward].slice(0, LIMIT),
    },
  };
}

/** The step forward to the place left by `stepBack`, or `null` when there is none. */
export function stepForward(
  current: FileTarget,
  history: FileHistory | undefined,
): FileHistoryStep | null {
  const next = history?.forward[0];
  if (!history || !next) return null;
  return {
    openFile: next,
    fileHistory: {
      back: [...history.back, current].slice(-LIMIT),
      forward: history.forward.slice(1),
    },
  };
}
