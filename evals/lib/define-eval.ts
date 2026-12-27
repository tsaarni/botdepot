/** What an eval is: the default export of `evals/<name>/eval.ts`, which `run.ts` finds and runs. */
import type { ParseArgsConfig, parseArgs } from "node:util";
import type { RunFolder } from "./run-folder.ts";

/** Switches as `parseArgs` of Node.js takes them. */
export type Options = NonNullable<ParseArgsConfig["options"]>;
/** What the user gave for the switches `O`, or their defaults. */
export type Values<O extends Options> = ReturnType<typeof parseArgs<{ options: O }>>["values"];

/** One input: a file in `cases/` of the eval. */
export interface Case {
  /** The name of the file without its extension. */
  id: string;
  text: string;
}

export interface Run<O extends Options> {
  values: Values<O>;
  /** All cases by name, or those of `--only`. At least one. */
  cases: readonly Case[];
  folder: RunFolder;
}

export interface Eval<O extends Options = Options> {
  options: O;
  /**
   * Runs the cases, prints the numbers, and saves them with `folder.finish`. With `--dry-run` it
   * calls no model, prints what it would send, and saves nothing. Fails when it cannot run at all;
   * a case that goes wrong belongs in the report.
   */
  run(run: Run<O>): Promise<void>;
}

/** Gives `run` the types of the switches in `options`. */
export const defineEval = <const O extends Options>(one: Eval<O>): Eval<O> => one;
