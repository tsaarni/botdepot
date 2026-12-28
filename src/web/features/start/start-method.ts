/**
 * How a browser starts agents: the server launches them, or the user runs a command in a terminal.
 * The start screen and the continue panel share the choice, which a browser keeps.
 */
import { browserPreferences, createStoredValue } from "../../data/state/stored-value.ts";

export type StartMethod = "server" | "terminal";

export const START_METHOD_OPTIONS = [
  { value: "server", label: "On the server host" },
  { value: "terminal", label: "From a terminal" },
] as const;

/** The method this browser used last; the server host when there is none. */
export const startMethod = createStoredValue<StartMethod>(
  browserPreferences,
  "botdepot:start-method",
  (raw) => (raw === "terminal" ? "terminal" : "server"),
);
