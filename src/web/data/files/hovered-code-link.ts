/** The code link under the reader's pointer or focus, which the file viewer tints. */
import type { CodeRange } from "../../../shared/file-links.ts";

/** The lines or characters a hovered code link points at. */
export interface CodeLinkPlace extends CodeRange {
  /** The link's path as written in the reply. */
  path: string;
  /** The git revision the link shows the file at; unset for the file on disk. */
  rev?: string;
  /** The changes the link shows, as its `?diff=`. */
  diff?: string;
}

type Listener = () => void;

let hovered: CodeLinkPlace | null = null;
const listeners = new Set<Listener>();

/** The hovered code link's place; `null` for none. */
export const hoveredCodeLink = {
  get: (): CodeLinkPlace | null => hovered,
  set(place: CodeLinkPlace | null) {
    if (place === hovered) return;
    hovered = place;
    for (const listener of listeners) listener();
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
