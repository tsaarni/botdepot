/**
 * Messages for a diagram's draw function that failed. Pure, so both the engine inside the QuickJS
 * sandbox (`diagram-engine.ts`) and the sandbox's host side (`diagram-sandbox.ts`) use them.
 */

export const notAFunction = "Diagram source must evaluate to a function: `(d) => { ... }`.";

/** What a value a draw function threw means to its author. */
export function explainDrawError(thrown: unknown): string {
  if (typeof thrown !== "object" || thrown === null || !("message" in thrown)) {
    return String(thrown);
  }
  const error = thrown as Error;
  // V8 says `x is not defined`, QuickJS `'x' is not defined`.
  const name =
    error.name === "ReferenceError" && /^'?([^'\s]+)'? is not defined$/.exec(error.message)?.[1];
  if (name) {
    return `draw uses ${name}, which it does not define. A draw program uses only its parameter \`d\` and values defined inside draw.`;
  }
  return error.message;
}
