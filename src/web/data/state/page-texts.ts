/**
 * What the user wrote or picked in submitted pages and has not added to a prompt, kept in this
 * browser. A page starts empty each time it opens, so this is all that is left of an earlier visit.
 */
import {
  browserPreferences,
  createStoredValue,
  isObject,
  type KeyValueStorage,
  parseRecord,
} from "./stored-value.ts";

/** The most characters kept from earlier visits to one page; the newest stay. */
const MAX_EARLIER_CHARS = 10_000;

interface PageTexts {
  /** From earlier visits, the oldest first. */
  earlier: string;
  /** From the visit that is open, or was the last. */
  current: string;
}

function parseTexts(raw: unknown): PageTexts | undefined {
  return isObject(raw) && typeof raw.earlier === "string" && typeof raw.current === "string"
    ? { earlier: raw.earlier, current: raw.current }
    : undefined;
}

/** Both texts, or the one that holds the other, as when the user wrote the same again. */
function join(older: string, newer: string): string {
  if (newer.includes(older)) return newer;
  if (older.includes(newer)) return older;
  return `${older}\n${newer}`.slice(-MAX_EARLIER_CHARS);
}

/** Create a store over `storage`. A page is named by the path of its URL, `/api/sessions/<id>/...`. */
export function createPageTextStore(storage?: KeyValueStorage) {
  const texts = createStoredValue(
    storage,
    "botdepot:page-texts",
    (raw) => parseRecord(raw, parseTexts),
    (map) => Object.keys(map).length === 0,
  );
  return {
    /** What a page that opens now has from its earlier visits; empty when there is none. */
    earlier(page: string): string {
      const kept = texts.get()[page];
      return kept ? join(kept.earlier, kept.current) : "";
    },
    /** Keep both texts of a page; nothing is kept when both are empty. */
    save(page: string, next: PageTexts) {
      const { [page]: old, ...rest } = texts.get();
      if ((old?.earlier ?? "") === next.earlier && (old?.current ?? "") === next.current) return;
      texts.set(next.earlier || next.current ? { ...rest, [page]: next } : rest);
    },
    deleteSessions(sessionIds: readonly string[]) {
      const pages = Object.entries(texts.get());
      const left = pages.filter(([page]) => !sessionIds.includes(page.split("/")[3]));
      if (left.length < pages.length) texts.set(Object.fromEntries(left));
    },
  };
}

export const pageTexts = createPageTextStore(browserPreferences);
