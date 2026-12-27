/**
 * How well models write animations from the guides `agent-animation` and `agent-diagram`, from
 * briefs in plain language that together need most of the calls. A model gets the findings of the
 * check back, and fixes them in a few rounds.
 *
 * With `--replay` no model writes: the figures of an earlier run are checked and drawn again, to
 * measure a change to the recorder or the check. `--judge` asks, once for each figure, whether the
 * pictures show what the text of the steps says.
 */
import { withEmptyDir } from "../lib/ask-model.ts";
import { defineEval } from "../lib/define-eval.ts";
import {
  briefOf,
  type FigureKey,
  figureJobs,
  nameOf,
  savedFigures,
  writeFigure,
} from "../lib/figures.ts";
import { inParallel, reasonOf } from "../lib/jobs.ts";
import { commonOptions, judgeOptions, listOf, wholeNumber, writerOptions } from "../lib/options.ts";
import { fileName } from "../lib/run-folder.ts";
import { type Checked, check } from "./check.ts";
import { askJudge, type JudgeStep, judgeParts, pictureTokens, readJudgement } from "./judge.ts";
import { judgeSteps, saveStills } from "./pictures.ts";
import { promptFor, SYSTEM } from "./prompt.ts";
import { type CaseResult, type Judged, reportOf, tables } from "./report.ts";

const baseOf = (key: FigureKey) => `${fileName(key.model)}/${nameOf(key)}`;
const titleOf = (key: FigureKey) => `${key.model}, ${nameOf(key)}`;

export default defineEval({
  options: {
    ...commonOptions,
    ...writerOptions,
    ...judgeOptions,
    /** Sends the pictures to the judge whole, and not at half their size. */
    "full-size": { type: "boolean", default: false },
  },
  async run({ values, cases, folder }) {
    const { judge, replay } = values;
    const concurrency = wholeNumber(values, "concurrency", 1);
    const runs = wholeNumber(values, "runs", 1);
    const fixRounds = wholeNumber(values, "max-feedback-rounds", 0);
    const briefs = cases.map(briefOf);
    const saved = replay === undefined ? [] : savedFigures(replay, "md", briefs);
    if (values["dry-run"]) {
      for (const brief of replay === undefined ? briefs : [])
        console.log(`${brief.id}: ${promptFor(brief, undefined).length} characters`);
      if (replay !== undefined && !judge) console.log(`${saved.length} figures. Nothing was sent.`);
      if (replay !== undefined && judge)
        for (const { model, brief, run, figure } of saved)
          showRequest(
            titleOf({ model, brief: brief.id, run }),
            await judgeSteps(await check(figure, brief), values["full-size"]),
          );
      return;
    }

    /** Has a figure judged when that was asked for, and saves it with its pictures. */
    const finish = async (
      result: CaseResult,
      last: Checked | undefined,
      more: object,
      cwd: string,
    ) => {
      const base = baseOf(result);
      let section = "";
      if (last) {
        folder.save(`${base}.md`, `${last.attempt.figure}\n`);
        try {
          const stills = await saveStills(folder, base, last);
          section = stills.section;
          if (stills.steps) result.steps = stills.steps;
        } catch (err) {
          result.failure ??= `The pictures could not be drawn: ${reasonOf(err)}`;
        }
        if (judge && last.playable) result.judged = await askAbout(judge, last, base, cwd);
      }
      folder.save(`${base}.transcript.json`, JSON.stringify({ ...result, ...more }, null, 2));
      return { result, section };
    };

    /** Asks about one figure, and saves the answer as it came. */
    const askAbout = async (model: string, last: Checked, base: string, cwd: string) => {
      const judged: Judged = { model, outputTokens: 0, costUsd: 0, steps: [] };
      try {
        const steps = await judgeSteps(last, values["full-size"]);
        if (!steps.some(({ facts }) => facts)) throw new Error("The animation has no steps.");
        const reply = await askJudge(model, steps, { cwd, effort: values["judge-effort"] });
        folder.save(`${base}.judge.txt`, `${reply.text}\n`);
        judged.outputTokens = reply.outputTokens;
        judged.costUsd = reply.costUsd;
        judged.steps = readJudgement(
          reply.text,
          steps.flatMap(({ key, facts }) => (facts ? [key] : [])),
        );
      } catch (err) {
        judged.failure = reasonOf(err);
      }
      return judged;
    };

    const write = (cwd: string) => {
      const jobs = figureJobs(listOf(values.models), runs, briefs);
      return inParallel(jobs, concurrency, async ({ model, brief, run }, i) => {
        const { rounds, failure } = await writeFigure<Checked>(
          model,
          fixRounds,
          { cwd, system: SYSTEM, effort: values.effort },
          (last) => promptFor(brief, last),
          (answer) => check(answer, brief),
        );
        const total = (of: "inputTokens" | "outputTokens" | "costUsd") =>
          rounds.reduce((sum, { reply }) => sum + reply[of], 0);
        const result: CaseResult = {
          model,
          brief: brief.id,
          run,
          attempts: rounds.map(({ checked }) => checked.attempt),
          inputTokens: total("inputTokens"),
          outputTokens: total("outputTokens"),
          costUsd: total("costUsd"),
          ...(failure && { failure }),
        };
        const answers = rounds.map(({ reply }) => reply.text);
        const done = await finish(result, rounds.at(-1)?.checked, { answers }, cwd);
        console.log(
          `[${i + 1}/${jobs.length}] ${titleOf(result)}: ${result.failure ?? `${rounds.length} answers, ${rounds.at(-1)?.checked.diagnostics.length} findings left`}`,
        );
        return done;
      });
    };

    const checkAgain = (cwd: string) =>
      inParallel(saved, concurrency, async ({ model, brief, run, figure }) => {
        const none = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
        const result: CaseResult = { model, brief: brief.id, run, attempts: [], ...none };
        let last: Checked | undefined;
        try {
          last = await check(figure, brief);
          result.attempts.push(last.attempt);
        } catch (err) {
          result.failure = reasonOf(err);
        }
        return finish(result, last, {}, cwd);
      });

    const done = await withEmptyDir(replay === undefined ? write : checkAgain);
    const results = done.map(({ result }) => result);
    const sections = done.map(({ section }) => section);
    folder.finish(reportOf(results, sections, judge), { results });
    console.log(`\n${tables(results, judge)}`);
  },
});

/** Prints what the judge would get about one figure. */
function showRequest(title: string, steps: readonly JudgeStep[]) {
  if (!steps.some(({ facts }) => facts)) {
    console.log(`===== ${title}: there are no steps, so nothing is sent\n`);
    return;
  }
  const pictures = steps.map(({ width, height }) => `[picture, ${width} × ${height} pixels]`);
  let shown = 0;
  const parts = judgeParts(steps).map((part) => ("text" in part ? part.text : pictures[shown++]));
  const tokens = steps.reduce((all, step) => all + pictureTokens(step), 0);
  console.log(
    `===== ${title}: ${steps.length} pictures of about ${tokens} tokens\n\n${parts.join("\n\n")}\n`,
  );
}
