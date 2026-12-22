/**
 * Work-steps display mode. The top-bar button's choice is kept in this browser; without one,
 * `config.yaml` `ui.workSteps` from `server.info` applies.
 */
import { useSyncExternalStore } from "react";
import type { WorkSteps } from "../../../protocol/ws-ui.ts";
import { browserPreferences, createStoredValue, isObject } from "./stored-value.ts";

export type StepsMode = WorkSteps;

const STEPS_MODES: readonly string[] = ["folded", "steps", "tools"] satisfies StepsMode[];

function isStepsMode(value: unknown): value is StepsMode {
  return typeof value === "string" && STEPS_MODES.includes(value);
}

/** The top-bar choice and the server default it was made over. */
interface StepsChoice {
  mode: StepsMode;
  over: StepsMode;
}

const choice = createStoredValue<StepsChoice | null>(
  browserPreferences,
  "botdepot:work-steps",
  (raw) =>
    isObject(raw) && isStepsMode(raw.mode) && isStepsMode(raw.over)
      ? { mode: raw.mode, over: raw.over }
      : null,
  (value) => value === null,
);

const listeners = new Set<() => void>();
/** The server default; null until `server.info` arrives, while a stored choice still applies. */
let defaultMode: StepsMode | null = null;

function subscribe(listener: () => void) {
  listeners.add(listener);
  const unsubscribe = choice.subscribe(listener);
  return () => {
    listeners.delete(listener);
    unsubscribe();
  };
}

function currentMode(): StepsMode {
  return choice.get()?.mode ?? defaultMode ?? "steps";
}

/** Current work-steps mode: the top-bar choice if set, else the configured server default. */
export function useStepsMode(): StepsMode {
  return useSyncExternalStore(subscribe, currentMode);
}

/** Next mode in the 3-state cycle: `folded` → `steps` → `tools` → `folded`. */
export function nextStepsMode(current: StepsMode): StepsMode {
  if (current === "folded") return "steps";
  if (current === "steps") return "tools";
  return "folded";
}

/**
 * Follow the server's `ui.workSteps` setting. A choice made over another default is dropped, so
 * a change on the settings page reaches browsers that pressed the button before it.
 */
export function applyWorkStepsDefault(next: StepsMode) {
  if (next === defaultMode) return;
  defaultMode = next;
  const stored = choice.get();
  if (stored && stored.over !== next) choice.set(null);
  for (const listener of listeners) listener();
}

/** Keep the top-bar choice in this browser. */
export function setStepsMode(next: StepsMode) {
  choice.set({ mode: next, over: defaultMode ?? choice.get()?.over ?? next });
}
