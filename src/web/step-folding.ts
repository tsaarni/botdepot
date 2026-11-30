/** The per-browser choice to show each turn's work steps or fold them under one summary line. */
import { useSyncExternalStore } from "react";

const storageKey = "botdepot:fold-steps";
const listeners = new Set<() => void>();

function read(): boolean {
  try {
    return localStorage.getItem(storageKey) === "true";
  } catch {
    return false;
  }
}

let folded = read();

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (ev: StorageEvent) => {
    if (ev.key !== storageKey) return;
    folded = read();
    notify();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Whether turns fold their work steps by default. */
export function useStepsFolded(): boolean {
  return useSyncExternalStore(subscribe, () => folded);
}

/** Save and apply the choice from a user event handler. */
export function setStepsFolded(next: boolean) {
  folded = next;
  try {
    if (next) localStorage.setItem(storageKey, "true");
    else localStorage.removeItem(storageKey);
  } catch {
    // Ignore storage errors.
  }
  notify();
}
