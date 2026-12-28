/** Compares a run with an earlier one: which pictures changed, and which counts. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Defects } from "../shared/diagram-defects.ts";
import type { RunFolder } from "../shared/run-folder.ts";
import { type CaseResult, columns } from "./report.ts";

export interface EarlierRun {
  dir: string;
  defects: ReadonlyMap<string, Defects>;
}

/** Reads the folder of an earlier run. Fails when it is not one of this eval. */
export function readEarlier(dir: string): EarlierRun {
  const file = path.join(dir, "summary.json");
  if (!existsSync(file)) throw new Error(`"${dir}" is not the folder of a run: no summary.json.`);
  const { results } = JSON.parse(readFileSync(file, "utf8")) as { results?: CaseResult[] };
  if (!Array.isArray(results) || results.some(({ defects }) => !defects))
    throw new Error(`"${dir}" is not a run of the layout eval.`);
  return { dir, defects: new Map(results.map(({ id, defects }) => [id, defects])) };
}

const panel = (label: string, picture: string) =>
  `<Panel label="${label}">\n\n![${label}](${picture})\n\n</Panel>`;

/**
 * The part of the report that shows each changed picture beside the earlier one. Copies the
 * earlier pictures into `folder`, so that the report outlives the earlier run.
 */
export function comparisonOf(
  earlier: EarlierRun,
  drawn: ReadonlyArray<{ result: CaseResult; whole: Uint8Array }>,
  folder: RunFolder,
): string {
  const changed: string[] = [];
  const same: string[] = [];
  const added: string[] = [];
  const pairs: Array<[before: Defects, after: Defects]> = [];
  for (const { result, whole } of drawn) {
    const { id, defects } = result;
    const before = earlier.defects.get(id);
    const picture = path.join(earlier.dir, `${id}.png`);
    if (!before || !existsSync(picture)) {
      added.push(id);
      continue;
    }
    pairs.push([before, defects]);
    const old = readFileSync(picture);
    if (old.equals(whole)) {
      same.push(id);
      continue;
    }
    const counts = columns
      .filter(([key]) => before[key] !== defects[key])
      .map(([key, title]) => `${title}: ${before[key]} → ${defects[key]}`);
    changed.push(
      `### ${id}: before and after`,
      counts.length ? `**${counts.join(", ")}**` : "No count changed. Look whether it is better.",
      [
        "<Columns>",
        panel("Before", folder.save(`before/${id}.png`, old)),
        panel("After", `${id}.png`),
        "</Columns>",
      ].join("\n"),
    );
  }
  const rows = columns.map(([key, title]) => {
    const [before, after] = [0, 1].map((side) =>
      pairs.reduce((sum, pair) => sum + (pair[side]?.[key] ?? 0), 0),
    ) as [number, number];
    return `| ${title} | ${before} | ${after} |${after > before ? " **Worse** |" : " |"}`;
  });
  return [
    "## Before and after",
    `**${changed.length / 3} of ${pairs.length} pictures changed** since \`${path.basename(earlier.dir)}\`.`,
    ["| Count | Before | After | |", "|---|---:|---:|---|", ...rows].join("\n"),
    ...changed,
    ...(same.length ? [`**Unchanged:** ${same.join(", ")}.`] : []),
    ...(added.length ? [`**Not in the earlier run:** ${added.join(", ")}.`] : []),
  ].join("\n\n");
}
