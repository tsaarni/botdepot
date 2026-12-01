/** In-memory work-steps display mode, defaulting to `config.yaml` `ui.workSteps` from `server.info`. */
import { useSyncExternalStore } from "react";
import type { WorkSteps } from "../protocol/ws-ui.ts";

export type StepsMode = WorkSteps;

const listeners = new Set<() => void>();
let defaultMode: StepsMode = "steps";
let override: StepsMode | null = null;

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Current work-steps mode: the top-bar override if set, else the configured server default. */
export function useStepsMode(): StepsMode {
  return useSyncExternalStore(subscribe, () => override ?? defaultMode);
}

/** Next mode in the 3-state cycle: `folded` → `steps` → `tools` → `folded`. */
export function nextStepsMode(current: StepsMode): StepsMode {
  if (current === "folded") return "steps";
  if (current === "steps") return "tools";
  return "folded";
}

/** Follow the server's `ui.workSteps` setting; a changed default clears any top-bar override. */
export function applyWorkStepsDefault(next: StepsMode) {
  if (next === defaultMode) return;
  defaultMode = next;
  override = null;
  notify();
}

/** Temporarily override the mode for this page from the top-bar button (not persisted). */
export function setStepsMode(next: StepsMode) {
  override = next;
  notify();
}
