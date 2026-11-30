/**
 * How a browser starts agents: the server launches them, or the user runs a command in a terminal.
 * The start screen and the continue panel share the choice, which a browser keeps.
 */

export type StartMethod = "server" | "terminal";

export const START_METHOD_TABS = [
  { id: "server", label: "On the server host" },
  { id: "terminal", label: "From a terminal" },
] as const;

const storageKey = "botdepot.newSessionTab";

/** The method this browser used last; the server host when there is none. */
export function storedStartMethod(): StartMethod {
  try {
    return localStorage.getItem(storageKey) === "terminal" ? "terminal" : "server";
  } catch {
    return "server";
  }
}

/** Remember the method from a user's tab choice. */
export function saveStartMethod(method: StartMethod) {
  try {
    localStorage.setItem(storageKey, method);
  } catch {
    // The choice is only a convenience.
  }
}
