/** The tables of the animation eval, the faults that the judge found, and the pictures of each step. */
import { type FigureKey, nameOf } from "../lib/figures.ts";
import { plain } from "../lib/run-folder.ts";
import type { Attempt } from "./check.ts";
import { type JudgedStep, QUESTIONS, type Question, questions } from "./judge.ts";
import type { StepFacts } from "./steps.ts";

/** One figure, with what it took to write it. */
export interface CaseResult extends FigureKey {
  /** The first answer, then one for each fix round. */
  attempts: Attempt[];
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  /** What ended the case early: the model gave no answer, or its figure broke this script. */
  failure?: string;
  /** Of the last answer; absent when nothing was recorded. */
  steps?: StepReport[];
  judged?: Judged;
}

/** A step of the last answer, as its recording and its picture tell. */
export interface StepReport extends StepFacts {
  /** Its picture equals the one before. */
  isSame: boolean;
}

export interface Judged {
  model: string;
  outputTokens: number;
  costUsd: number;
  steps: JudgedStep[];
  /** Why there are no steps. */
  failure?: string;
}

/** Every "no" of the judge with its reason, and the figures it did not judge. */
function judgeReport(results: readonly CaseResult[], judge: string): string {
  const judged = results.flatMap(({ judged, ...one }) => (judged ? [{ ...one, judged }] : []));
  const failed = judged.filter(({ judged }) => judged.failure);
  const faults = judged.flatMap(({ judged, ...one }) => {
    const found = judged.steps.flatMap((step) =>
      questions.flatMap((id) =>
        step[id].answer === "no"
          ? [`- **Step ${step.key}, ${id}:** ${plain(step[id].reason)}`]
          : [],
      ),
    );
    return found.length ? [`### ${one.model}: ${nameOf(one)}\n\n${found.join("\n")}`] : [];
  });
  return [
    `## What ${judge} found`,
    `Each point is a question that it answered with "no":\n\n${questions.map((id) => `- **${id}:** ${QUESTIONS[id]}`).join("\n")}`,
    ...(faults.length ? faults : ['There is no "no".']),
    ...(failed.length
      ? [
          `### Not judged\n\n${failed.map((one) => `- ${one.model}, ${nameOf(one)}: ${one.judged.failure}`).join("\n")}`,
        ]
      : []),
  ].join("\n\n");
}

/** The numbers of a case or of several, with the first answer and the last. */
function row(results: readonly CaseResult[], judge: string | undefined): string {
  const answered = results.flatMap(({ attempts }) => {
    const [first, last] = [attempts[0], attempts.at(-1)];
    return first && last ? [[first, last] as const] : [];
  });
  const sum = (of: (attempt: Attempt) => number, which: 0 | 1) =>
    answered.reduce((all, pair) => all + of(pair[which]), 0);
  const change = (of: (attempt: Attempt) => number) => {
    const [first, last] = [sum(of, 0), sum(of, 1)];
    return first === last ? `${last}` : `${first} → ${last}`;
  };
  const total = (of: (result: CaseResult) => number) =>
    results.reduce((all, result) => all + of(result), 0);
  const count = (of: (step: StepReport) => number) =>
    results.flatMap(({ steps }) => steps ?? []).reduce((all, step) => all + of(step), 0);
  /** How many steps got a "no", of those that the question applies to. */
  const judgedNo = (id: Question) => {
    const answers = results.flatMap(({ judged }) => judged?.steps.map((step) => step[id].answer));
    const no = answers.filter((answer) => answer === "no").length;
    return `${no}/${no + answers.filter((answer) => answer === "yes").length}`;
  };
  const missing = new Set(answered.flatMap(([, last]) => last.missing));
  const { overlap, overflow, unplaced } = {
    overlap: change(({ defects }) => defects.overlap),
    overflow: change(({ defects }) => defects.overflow),
    unplaced: change(({ defects }) => defects.unplaced),
  };
  return [
    `${answered.filter(([, last]) => !last.diagnostics.length).length}/${results.length}`,
    total(({ attempts }) => attempts.length),
    change(({ errors }) => errors),
    overlap,
    overflow,
    unplaced,
    change(({ defects: { zoom, width, other }, ignored }) => zoom + width + other + ignored),
    sum(({ pictures }) => pictures, 1),
    sum(({ steps }) => steps, 1),
    sum(({ lines }) => lines, 1),
    sum(({ coordinates }) => coordinates, 1),
    count(({ isSame }) => (isSame ? 1 : 0)),
    count(({ vanished }) => vanished),
    [...missing].join(", ").replaceAll("|", " or ") || "-",
    total(({ outputTokens }) => outputTokens),
    `$${total(({ costUsd }) => costUsd).toFixed(3)}`,
    ...(judge
      ? [
          ...questions.map(judgedNo),
          results.filter(({ judged }) => !judged || judged.failure).length,
          `$${total(({ judged }) => judged?.costUsd ?? 0).toFixed(3)}`,
        ]
      : []),
  ].join(" | ");
}
const columns = (judge: string | undefined) =>
  "Clean | Answers | Errors | Overlap | Overflow | Unplaced | Other | Pictures | Steps | Lines | Coordinates | Same | Vanished | Without | Output tokens | Cost" +
  (judge ? " | Direction no | State no | Agrees no | Not judged | Judge cost" : "");
const rule = (judge: string | undefined) =>
  `---:|${"---:|".repeat(12)}---|---:|---:|${judge ? "---:|".repeat(5) : ""}`;

/** A table for the cases and one for each model, with what their columns mean. */
export function tables(results: readonly CaseResult[], judge: string | undefined): string {
  const failed = results.filter(({ failure }) => failure);
  return [
    "Overlap, Overflow, Unplaced, and most of Other count each finding once for every picture that has it, so compare them with Pictures. `3 → 0` is the first answer and the last. Clean is without any finding at the end, and Without are calls that fit the brief and are not in the last script. Same are pictures that equal the one before, and Vanished are messages taken in by `into` in a step that changes nothing else in the picture; neither makes a figure less clean. The check reports at most 10 findings in pictures at a time, and one that several choices share only for the first of them.",
    "",
    ...(judge
      ? [
          `The last columns are from ${judge}, and the report explains them: \`1/6\` is one step with the answer "no" of six that the question applies to. They do not make a figure less clean.`,
          "",
        ]
      : []),
    `| Model | Brief | ${columns(judge)} |`,
    `|---|---|${rule(judge)}`,
    ...results.map((one) => `| ${one.model} | ${nameOf(one)} | ${row([one], judge)} |`),
    "",
    "## All briefs",
    "",
    `| Model | ${columns(judge)} |`,
    `|---|${rule(judge)}`,
    ...[...new Set(results.map(({ model }) => model))].map(
      (model) =>
        `| ${model} | ${row(
          results.filter((one) => one.model === model),
          judge,
        )} |`,
    ),
    ...(failed.length ? ["", "## Cut short", ""] : []),
    ...failed.map((one) => `- ${one.model}, ${nameOf(one)}: ${plain(one.failure ?? "")}`),
    "",
  ].join("\n");
}

/** The report as a document. `sections` has the pictures of each case, for its place in `results`. */
export const reportOf = (
  results: readonly CaseResult[],
  sections: readonly string[],
  judge: string | undefined,
) =>
  [
    "# Animation eval",
    tables(results, judge),
    ...(judge ? [judgeReport(results, judge)] : []),
    "## Pictures after each step",
    ...results.map(
      (one, i) =>
        `### ${one.model}: ${nameOf(one)}\n\n${one.failure ? `Cut short: ${plain(one.failure)}\n\n` : ""}${sections[i]}`,
    ),
  ].join("\n\n");
