/** What an eval is: a function that runs its cases, prints the numbers, and saves a report. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { RunFolder } from "./run-folder.ts";

/** One input: a file in `cases/` of the eval. */
export interface Case {
  /** The name of the file without its extension. */
  id: string;
  text: string;
}

export interface Run<O> {
  options: O;
  /** All cases by name, or those of `only`. At least one. */
  cases: readonly Case[];
  folder: RunFolder;
}

/** Runs the eval, and returns the folder with its `report.mdx`. */
export type Eval<O> = (options?: Partial<O>) => Promise<string>;

/**
 * Makes the eval in the folder `dir`. `run` runs the cases, prints the numbers, and saves them with
 * `folder.finish`. With `dryRun` it calls no model, prints what it would send, and saves nothing. It
 * fails when it cannot run at all; a case that goes wrong belongs in the report.
 */
export function defineEval<O extends { only?: string[] }>(
  dir: string,
  defaults: O,
  run: (run: Run<O>) => Promise<void>,
): Eval<O> {
  return async (given = {}) => {
    const unknown = Object.keys(given).filter((name) => !(name in defaults));
    if (unknown.length)
      throw new Error(
        `There is no option ${unknown.join(", ")}. Options: ${Object.keys(defaults).join(", ")}.`,
      );
    const options = { ...defaults, ...given };
    const folder = new RunFolder(path.basename(dir));
    try {
      await run({ options, cases: casesOf(dir, options.only), folder });
    } finally {
      if (folder.isUsed) console.log(`\nOutput: ${path.relative(process.cwd(), folder.dir)}`);
    }
    return folder.dir;
  };
}

/** The files in the `cases/` of `dir`, by name, or those that `only` lists. */
function casesOf(dir: string, only: string[] | undefined): Case[] {
  const all = readdirSync(path.join(dir, "cases"))
    .sort()
    .map((file) => ({ id: path.parse(file).name, file: path.join(dir, "cases", file) }));
  const wanted = only ?? all.map(({ id }) => id);
  const unknown = wanted.filter((id) => !all.some((one) => one.id === id));
  if (unknown.length || !wanted.length)
    throw new Error(
      `There is no case "${unknown.join('", "')}". Cases: ${all.map(({ id }) => id).join(", ")}.`,
    );
  return all
    .filter(({ id }) => wanted.includes(id))
    .map(({ id, file }) => ({ id, text: readFileSync(file, "utf8") }));
}
