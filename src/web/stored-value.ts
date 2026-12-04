/**
 * Values kept in browser storage: one JSON value per key, cached in memory, read through
 * `useSyncExternalStore`. `localStorage` holds preferences that outlive the browser;
 * `sessionStorage` holds where the reader is in each session, for this tab across reloads.
 */
import { useSyncExternalStore } from "react";

export type KeyValueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** A value in browser storage that components can subscribe to. */
export interface StoredValue<T> {
  get: () => T;
  /** Store `value`; a value that `isEmpty` accepts removes the key instead. */
  set: (value: T) => void;
  subscribe: (listener: () => void) => () => void;
}

/**
 * Create a stored value under `key`. `parse` turns the stored JSON (`undefined` when missing or
 * malformed) into a valid value, so a stale or hand-edited entry never reaches a component.
 * Storage errors (quota, private mode) are ignored: the in-memory value still holds.
 */
export function createStoredValue<T>(
  storage: KeyValueStorage | undefined,
  key: string,
  parse: (raw: unknown) => T,
  isEmpty: (value: T) => boolean = () => false,
): StoredValue<T> {
  let cache: { value: T } | null = null;
  const listeners = new Set<() => void>();

  function read(): T {
    try {
      const raw = storage?.getItem(key);
      return parse(raw ? (JSON.parse(raw) as unknown) : undefined);
    } catch {
      return parse(undefined);
    }
  }

  function notify() {
    for (const listener of listeners) listener();
  }

  // Another tab changed a `localStorage` value: read it again.
  function onStorage(event: StorageEvent) {
    if (event.key !== key && event.key !== null) return;
    cache = null;
    notify();
  }

  return {
    get() {
      if (!cache) cache = { value: read() };
      return cache.value;
    },
    set(value) {
      cache = { value };
      try {
        if (isEmpty(value)) storage?.removeItem(key);
        else storage?.setItem(key, JSON.stringify(value));
      } catch {
        // Keep the in-memory value.
      }
      notify();
    },
    subscribe(listener) {
      if (listeners.size === 0 && typeof window !== "undefined") {
        window.addEventListener("storage", onStorage);
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && typeof window !== "undefined") {
          window.removeEventListener("storage", onStorage);
        }
      };
    },
  };
}

/** Subscribe a component to a stored value. */
export function useStoredValue<T>(stored: StoredValue<T>): T {
  return useSyncExternalStore(stored.subscribe, stored.get);
}

function browserStorage(name: "localStorage" | "sessionStorage"): KeyValueStorage | undefined {
  try {
    return typeof window !== "undefined" ? window[name] : undefined;
  } catch {
    return undefined;
  }
}

/** This browser's storage for preferences, kept across restarts and shared by its tabs. */
export const browserPreferences = browserStorage("localStorage");
/** This tab's storage for view positions, kept across reloads. */
export const tabViews = browserStorage("sessionStorage");

/** Parse a JSON object into a record of valid entries, dropping the rest. */
export function parseRecord<T>(
  raw: unknown,
  parseEntry: (entry: unknown) => T | undefined,
): Record<string, T> {
  const out: Record<string, T> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [id, entry] of Object.entries(raw)) {
    const parsed = parseEntry(entry);
    if (parsed !== undefined) out[id] = parsed;
  }
  return out;
}

/** Whether `value` is a plain object, for entry parsers. */
export function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
