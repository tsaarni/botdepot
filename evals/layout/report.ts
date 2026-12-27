/** The report of the layout eval: the counts, the shared faults, and each picture with its review. */
import type { Defects } from "../lib/diagram-defects.ts";
import { plain } from "../lib/run-folder.ts";
import type { Review, Theme } from "./judge.ts";

export interface CaseResult {
  id: string;
  defects: Defects;
  /** What the compiler reports to the author of the diagram. */
  diagnostics: string[];
  review?: Review;
  /** Why there is no review, when one was asked for. */
  failure?: string;
}

const columns: ReadonlyArray<[keyof Defects, string]> = [
  ["crossings", "Crossings"],
  ["edgeThroughShape", "Through shapes"],
  ["labelOverlap", "Label overlaps"],
  ["cornerEnds", "Ends at corners"],
  ["leavesFrame", "Leaves frame"],
];
const weights = ["major", "minor", "detail"] as const;

/** A row for each case and one for all, with the notes of the judge by weight when there is one. */
export function countsTable(results: readonly CaseResult[]): string {
  const isJudged = results.some(({ review }) => review);
  const row = (name: string, of: readonly CaseResult[]) => {
    const notes = of.flatMap(({ review }) => review?.notes ?? []);
    const cells = [
      ...columns.map(([key]) => of.reduce((sum, { defects }) => sum + defects[key], 0)),
      of.reduce((sum, { diagnostics }) => sum + diagnostics.length, 0),
      ...(isJudged ? weights.map((w) => notes.filter((n) => n.weight === w).length) : []),
    ];
    return `| ${name} | ${cells.join(" | ")} |`;
  };
  const heads = [
    ...columns.map(([, title]) => title),
    "Diagnostics",
    ...(isJudged ? ["Major", "Minor", "Detail"] : []),
  ];
  return [
    `| Case | ${heads.join(" | ")} |`,
    `|---|${"---:|".repeat(heads.length)}`,
    ...results.map((one) => row(one.id, [one])),
    row("**All**", results),
  ].join("\n");
}

const list = (points: readonly string[]) => points.map((point) => `- ${point}`).join("\n");

/** The report as a document. The picture of a case is `<id>.png` beside it. */
export function reportOf(results: readonly CaseResult[], themes: readonly Theme[]): string {
  const parts = ["# Layout eval", countsTable(results)];
  if (themes.length)
    parts.push(
      "## Shared faults",
      list(
        themes.map(
          ({ title, rule, cases }) => `**${plain(title)}** (${cases.join(", ")}): ${plain(rule)}`,
        ),
      ),
    );
  for (const { id, diagnostics, review, failure } of results) {
    parts.push(`## ${id}`, `![${id}](${id}.png)`);
    if (diagnostics.length) parts.push(list(diagnostics.map(plain)));
    if (failure) parts.push(`Not reviewed: ${plain(failure)}`);
    if (review) parts.push(plain(review.impression));
    if (review?.notes.length)
      parts.push(
        list(
          review.notes.map(
            ({ weight, where, problem, change }) =>
              `**${weight}, ${plain(where)}:** ${plain(problem)} *Change:* ${plain(change)}`,
          ),
        ),
      );
  }
  return parts.join("\n\n");
}
