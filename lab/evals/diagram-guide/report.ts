/** The tables and pictures of the diagram eval. */
import type { Defects } from "../shared/diagram-defects.ts";
import { type FigureKey, nameOf } from "../shared/figures.ts";
import { plain } from "../shared/run-folder.ts";
import type { Verdict } from "./judge.ts";

/** One figure, by its last answer. */
export interface CaseResult extends FigureKey {
  ok: boolean;
  /** Without any diagnostic at the end. */
  isClean: boolean;
  /** 0 when an earlier run was replayed. */
  rounds: number;
  sourceTokens: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  errors: number;
  warnings: number;
  /** Ids that a step focuses and that name no element. */
  unresolved: string[];
  defects?: Defects;
  /** The picture, as a link from the report. */
  picture?: string;
  /** The picture of the replayed run. */
  earlier?: string;
  verdict?: Verdict;
  /** What ended the case early, or kept the judge from answering. */
  failure?: string;
}

const sum = (results: readonly CaseResult[], of: (one: CaseResult) => number) =>
  results.reduce((all, one) => all + of(one), 0);

/** The numbers of one case, or of several together. */
const row = (results: readonly CaseResult[]) =>
  [
    `${results.filter(({ isClean }) => isClean).length}/${results.length}`,
    sum(results, ({ rounds }) => rounds),
    sum(results, ({ errors }) => errors),
    sum(results, ({ warnings }) => warnings),
    sum(results, ({ unresolved }) => unresolved.length),
    sum(results, ({ defects }) => defects?.crossings ?? 0),
    sum(results, ({ defects }) => defects?.edgeThroughShape ?? 0),
    sum(results, ({ defects }) => defects?.labelOverlap ?? 0),
    sum(results, ({ sourceTokens }) => sourceTokens),
    sum(results, ({ outputTokens }) => outputTokens),
    `$${sum(results, ({ costUsd }) => costUsd).toFixed(3)}`,
  ].join(" | ");
const COLUMNS =
  "Clean | Rounds | Errors | Warnings | Unresolved steps | Crossings | Through shapes | Label overlaps | Source tokens | Output tokens | Cost";
const RULE = "---:|".repeat(11);

/** A table for the cases and one for each model, and the count of the verdicts. */
export function tables(results: readonly CaseResult[]): string {
  const verdicts = results.flatMap(({ verdict }) => verdict ?? []);
  const wins = (of: Verdict["winner"]) => verdicts.filter(({ winner }) => winner === of).length;
  const failed = results.filter(({ failure }) => failure);
  return [
    `| Model | Brief | ${COLUMNS} |\n|---|---|${RULE}\n${results.map((one) => `| ${one.model} | ${nameOf(one)} | ${row([one])} |`).join("\n")}`,
    `## All briefs`,
    `| Model | ${COLUMNS} |\n|---|${RULE}\n${[...new Set(results.map(({ model }) => model))]
      .map((model) => `| ${model} | ${row(results.filter((one) => one.model === model))} |`)
      .join("\n")}`,
    ...(verdicts.length
      ? [
          `The judge prefers the new picture ${wins("after")} times and the earlier one ${wins("before")} times, and sees no difference ${wins("tie")} times.`,
        ]
      : []),
    ...(failed.length
      ? [
          "## Cut short",
          failed
            .map((one) => `- ${one.model}, ${nameOf(one)}: ${plain(one.failure ?? "")}`)
            .join("\n"),
        ]
      : []),
  ].join("\n\n");
}

/** The tables, then each picture, beside the earlier one when a run was replayed. */
export function reportOf(results: readonly CaseResult[]): string {
  const show = (file: string | undefined, alt: string) =>
    file ? `![${alt}](${file})` : "No picture.";
  const sections = results.map((one) => {
    const { model, picture, earlier, verdict } = one;
    const name = nameOf(one);
    const pictures = earlier
      ? `<Columns>\n<Panel label="Before">\n\n${show(earlier, `${name} before`)}\n\n</Panel>\n<Panel label="After">\n\n${show(picture, `${name} after`)}\n\n</Panel>\n</Columns>`
      : show(picture, name);
    const judged =
      verdict &&
      `**Better: ${verdict.winner}** (before ${verdict.scores.before}, after ${verdict.scores.after}). ${plain(verdict.reason)}`;
    return [`## ${model}: ${name}`, pictures, ...(judged ? [judged] : [])].join("\n\n");
  });
  return ["# Diagram eval", tables(results), ...sections].join("\n\n");
}
