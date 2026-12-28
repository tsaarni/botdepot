/** The options that evals share, with the same names, defaults, and limits in each. */

/** For every eval. */
export const commonOptions = {
  /** Names of cases, by default all. */
  only: undefined as string[] | undefined,
  /** How many cases run at a time. */
  concurrency: 6,
  /** Calls no model. */
  dryRun: false,
};

/** For an eval in which models write something. The cheapest one shows first where a guide fails. */
export const writerOptions = {
  models: ["haiku"],
  effort: "low",
  /** How often each model writes each case. */
  runs: 3,
  /** How often it may fix its figure. */
  maxFeedbackRounds: 3,
  /** The folder of an earlier run, whose figures are checked again. No model writes. */
  replay: undefined as string | undefined,
};

/** For an eval that has a judge. */
export const judgeOptions = {
  /** The model that judges. Without it, only code measures. */
  judge: undefined as string | undefined,
  judgeEffort: "medium",
};

/** Fails unless `options[name]` is a whole number from `from` to 10. */
export function checkWhole<K extends string>(
  options: Record<K, number>,
  name: K,
  from: number,
): void {
  const value = options[name];
  if (!Number.isInteger(value) || value < from || value > 10)
    throw new Error(`${name} must be a whole number from ${from} to 10.`);
}
