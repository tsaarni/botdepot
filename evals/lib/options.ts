/** The switches that evals share, with the same names, defaults, and limits in each. */

/** For every eval that can run its cases side by side. */
export const commonOptions = {
  /** Names of cases, with commas between them. */
  only: { type: "string" },
  concurrency: { type: "string", default: "6" },
  "dry-run": { type: "boolean", default: false },
} as const;

/** For an eval in which models write something. The cheapest one shows first where a guide fails. */
export const writerOptions = {
  models: { type: "string", default: "haiku" },
  effort: { type: "string", default: "low" },
  runs: { type: "string", default: "3" },
  "max-feedback-rounds": { type: "string", default: "3" },
  /** The folder of an earlier run, whose figures are checked again. No model writes. */
  replay: { type: "string" },
} as const;

/** For an eval that has a judge. Without `judge`, only code measures. */
export const judgeOptions = {
  judge: { type: "string" },
  "judge-effort": { type: "string", default: "medium" },
} as const;

/** The whole number in `values[name]`; fails outside `from` to 10. */
export function wholeNumber<K extends string>(
  values: Record<K, string>,
  name: K,
  from: number,
): number {
  const value = Number(values[name]);
  if (!Number.isInteger(value) || value < from || value > 10)
    throw new Error(`--${name} must be a whole number from ${from} to 10.`);
  return value;
}

/** The parts of a list with commas, without empty ones. */
export const listOf = (text: string) =>
  text
    .split(",")
    .map((one) => one.trim())
    .filter(Boolean);
