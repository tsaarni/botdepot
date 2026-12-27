/**
 * `pnpm eval`: lists the evals, one for each folder here that has an `eval.ts`.
 * `pnpm eval <name> [switches]` runs one, and `pnpm eval <name> --help` lists its switches.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { splitFrontmatter } from "../src/server/base/frontmatter.ts";
import type { Case, Eval } from "./lib/define-eval.ts";
import { listOf } from "./lib/options.ts";
import { RunFolder } from "./lib/run-folder.ts";

const here = import.meta.dirname;
const names = readdirSync(here)
  .filter((name) => existsSync(path.join(here, name, "eval.ts")))
  .sort();
const [name, ...args] = process.argv.slice(2);

/** What an eval measures, from the `summary` of its README. */
function summaryOf(of: string): string {
  const readme = readFileSync(path.join(here, of, "README.mdx"), "utf8");
  return splitFrontmatter(readme)?.fields.get("summary") ?? "";
}

/** The files in the eval's `cases/`, by name, or those that `only` lists. */
function casesOf(of: string, only: string | undefined): Case[] {
  const folder = path.join(here, of, "cases");
  const all = readdirSync(folder)
    .sort()
    .map((file) => ({ id: path.parse(file).name, file: path.join(folder, file) }));
  const wanted = only === undefined ? all.map(({ id }) => id) : listOf(only);
  const unknown = wanted.filter((id) => !all.some((one) => one.id === id));
  if (unknown.length || !wanted.length)
    throw new Error(
      `There is no case "${unknown.join('", "')}". Cases: ${all.map(({ id }) => id).join(", ")}.`,
    );
  return all
    .filter(({ id }) => wanted.includes(id))
    .map(({ id, file }) => ({ id, text: readFileSync(file, "utf8") }));
}

async function main() {
  if (name === undefined || name.startsWith("-")) {
    const width = Math.max(...names.map((one) => one.length));
    for (const one of names) console.log(`${one.padEnd(width)}  ${summaryOf(one)}`);
    console.log("\nRun one: pnpm eval <name> [switches]. Its switches: pnpm eval <name> --help");
    return;
  }
  if (!names.includes(name))
    throw new Error(`There is no eval "${name}". Evals: ${names.join(", ")}.`);
  const { default: one } = (await import(`./${name}/eval.ts`)) as { default: Eval };
  const { values } = parseArgs({
    args,
    options: { ...one.options, help: { type: "boolean", default: false } },
  });
  if (values.help) {
    console.log(`${summaryOf(name)}\n`);
    for (const [key, { type, default: value }] of Object.entries(one.options))
      console.log(`  --${key}${type === "string" ? ` <${value ?? "none"}>` : ""}`);
    console.log(`\nWhat they do: evals/README.md and evals/${name}/README.mdx`);
    return;
  }
  const folder = new RunFolder(name);
  try {
    await one.run({ values, cases: casesOf(name, (values as { only?: string }).only), folder });
  } finally {
    if (folder.isUsed) console.log(`\nOutput: ${path.relative(process.cwd(), folder.dir)}`);
  }
}

try {
  await main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
// A server that an eval started can keep the process alive.
process.exit();
