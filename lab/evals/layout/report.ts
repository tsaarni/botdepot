/** The report of the layout eval: what to decide, what changed, the counts, and each review. */
import type { Scene } from "../../../src/diagram-next/types.ts";
import type { Defects } from "../shared/diagram-defects.ts";
import { plain } from "../shared/run-folder.ts";
import type { Review, Theme } from "./judge.ts";
import { markScript } from "./marks.ts";

export interface CaseResult {
  id: string;
  defects: Defects;
  /** What the compiler reports to the author of the diagram. */
  diagnostics: string[];
  review?: Review;
  /** Why there is no review, when one was asked for. */
  failure?: string;
}

/** What a person decided about a finding. */
export interface Decision {
  finding: string;
  decision: "fixed" | "intended";
  reason: string;
  /** The day, as `2026-12-27`. */
  date: string;
}

/** A case with what the report draws from. */
export interface DrawnCase {
  result: CaseResult;
  source: string;
  scene: Scene;
}

/** How many of the shared faults are marked on a diagram. The others get a line each. */
const MARKED = 5;

/** The counts and their titles, in the order of the tables. */
export const columns: ReadonlyArray<[keyof Defects, string]> = [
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

/** The cases that have a shared fault. */
export const casesIn = ({ notes }: Theme) => [...new Set(notes.map((one) => one.case))];

/** The diagram that shows most of a shared fault, with a ring on each place. */
function markedDiagram(theme: Theme, name: string, drawn: readonly DrawnCase[]): string[] {
  const candidates = casesIn(theme).flatMap((id) => {
    const one = drawn.find(({ result }) => result.id === id);
    if (!one) return [];
    const notes = theme.notes
      .filter((ref) => ref.case === id)
      .flatMap(({ index }) => one.result.review?.notes[index] ?? []);
    const script = markScript(one.scene, notes);
    return script ? [{ id, source: one.source.trim(), script, size: notes.length }] : [];
  });
  const [best] = candidates.sort((a, b) => b.size - a.size);
  if (!best) return [];
  return [
    `<Diagram id="${name}" caption="${best.id}. Press Next to see each place.">`,
    `\`\`\`json\n${best.source}\n\`\`\``,
    `\`\`\`js\n${best.script}\n\`\`\``,
    "</Diagram>",
  ];
}

function decisionParts(
  drawn: readonly DrawnCase[],
  themes: readonly Theme[],
  decisions: readonly Decision[],
): string[] {
  const open = themes.filter(({ intended }) => !intended);
  const known = themes.flatMap(({ intended }) =>
    decisions.filter(({ finding }) => finding === intended),
  );
  const parts: string[] = [];
  if (open.length)
    parts.push(
      "## To decide",
      "For each fault: **fix** it in the compiler, or call it **intended** in `lab/evals/layout/decisions.json`. The worst come first.",
    );
  for (const [i, theme] of open.slice(0, MARKED).entries()) {
    const ids = casesIn(theme);
    parts.push(
      `### ${i + 1}. ${plain(theme.title)}`,
      plain(theme.seen),
      list([
        `**Suggested rule:** ${plain(theme.rule)}`,
        `**Seen in ${ids.length} of ${drawn.length}:** ${ids.join(", ")}`,
      ]),
      ...markedDiagram(theme, `fault-${i + 1}`, drawn),
    );
  }
  if (open.length > MARKED)
    parts.push(
      "### Smaller faults",
      list(
        open
          .slice(MARKED)
          .map(
            (theme) =>
              `**${plain(theme.title)}** (${casesIn(theme).join(", ")}): ${plain(theme.seen)}`,
          ),
      ),
    );
  if (known.length)
    parts.push(
      "## Already decided",
      "The judge reported these again. There is nothing to do.",
      list([...new Set(known)].map(({ finding, reason }) => `**${finding}:** ${reason}`)),
    );
  return parts;
}

/**
 * The report as a document. The picture of a case is `<id>.png` beside it. `comparison` is the part
 * on an earlier run.
 */
export function reportOf(
  drawn: readonly DrawnCase[],
  themes: readonly Theme[],
  decisions: readonly Decision[],
  comparison?: string,
): string {
  const results = drawn.map(({ result }) => result);
  const parts = [
    "# Layout eval",
    ...(comparison ? [comparison] : []),
    ...decisionParts(drawn, themes, decisions),
    "## Counts",
    countsTable(results),
    "## Diagrams",
  ];
  for (const { id, diagnostics, review, failure } of results) {
    parts.push(`### ${id}`, `![${id}](${id}.png)`);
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
