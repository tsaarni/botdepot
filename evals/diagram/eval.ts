/**
 * How well models write JSON diagrams from the guide `agent-diagram`, from briefs in plain
 * language. A model gets the diagnostics of the compiler back, and fixes them in a few rounds.
 *
 * With `--replay` no model writes: the compiler draws the figures of an earlier run again, beside
 * the pictures from then. `--judge` then compares each pair.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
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
import { fileName, type RunFolder } from "../lib/run-folder.ts";
import { type Checked, check } from "./check.ts";
import { askVerdict } from "./judge.ts";
import { promptFor, SYSTEM, sourceIn } from "./prompt.ts";
import { type CaseResult, reportOf, tables } from "./report.ts";

/** Saves a figure and its picture, and gives its numbers without those of a model. */
function resultOf(key: FigureKey, last: Checked | undefined, folder: RunFolder): CaseResult {
  const base = `${fileName(key.model)}/${nameOf(key)}`;
  const count = (of: "error" | "warning") =>
    last?.diagnostics.filter(({ severity }) => severity === of).length ?? 0;
  if (last) folder.save(`${base}.json`, last.source);
  return {
    ...key,
    ok: last?.ok ?? false,
    isClean: !!last?.ok && !last.diagnostics.length,
    rounds: 0,
    sourceTokens: Math.ceil((last?.source.length ?? 0) / 4),
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    errors: count("error"),
    warnings: count("warning"),
    unresolved: last?.unresolved ?? [],
    ...(last?.defects && { defects: last.defects }),
    ...(last?.png && { picture: folder.save(`${base}.png`, last.png) }),
  };
}

export default defineEval({
  options: { ...commonOptions, ...writerOptions, ...judgeOptions },
  async run({ values, cases, folder }) {
    const { judge, replay } = values;
    if (judge && !replay)
      throw new Error(
        "--judge compares with an earlier run, so it needs --replay with its folder.",
      );
    const concurrency = wholeNumber(values, "concurrency", 1);
    const runs = wholeNumber(values, "runs", 1);
    const fixRounds = wholeNumber(values, "max-feedback-rounds", 0);
    const briefs = cases.map(briefOf);
    if (values["dry-run"]) {
      if (replay)
        console.log(`${savedFigures(replay, "json", briefs).length} figures. Nothing was sent.`);
      else
        for (const brief of briefs)
          console.log(`${brief.id}: ${promptFor(brief, undefined).length} characters`);
      return;
    }

    const write = (cwd: string) => {
      const jobs = figureJobs(listOf(values.models), runs, briefs);
      return inParallel(jobs, concurrency, async ({ model, brief, run }, i) => {
        const { rounds, failure } = await writeFigure<Checked>(
          model,
          fixRounds,
          { cwd, system: SYSTEM, effort: values.effort },
          (last) => promptFor(brief, last),
          (answer) => check(sourceIn(answer), brief),
        );
        const key = { model, brief: brief.id, run };
        const result = resultOf(key, rounds.at(-1)?.checked, folder);
        result.rounds = rounds.length;
        for (const { reply } of rounds) {
          result.inputTokens += reply.inputTokens;
          result.outputTokens += reply.outputTokens;
          result.costUsd += reply.costUsd;
        }
        if (failure) result.failure = failure;
        const transcript = rounds.map(({ reply, checked: { png: _, ...checked } }) => ({
          reply,
          checked,
        }));
        folder.save(
          `${fileName(model)}/${nameOf(key)}.transcript.json`,
          JSON.stringify({ ...result, transcript }, null, 2),
        );
        console.log(
          `[${i + 1}/${jobs.length}] ${model}, ${nameOf(key)}: ${failure ?? `${rounds.length} answers, ${result.errors + result.warnings} findings left`}`,
        );
        return result;
      });
    };

    const drawAgain = (cwd: string, dir: string) =>
      inParallel(
        savedFigures(dir, "json", briefs),
        concurrency,
        async ({ model, brief, run, figure }) => {
          const key = { model, brief: brief.id, run };
          const checked = await check(figure, brief);
          const result = resultOf(key, checked, folder);
          // Older runs named the first picture of several `-r1`.
          const old = [nameOf(key), `${brief.id}-r${run}`]
            .map((name) => path.join(dir, model, `${name}.png`))
            .find((file) => existsSync(file));
          if (!old) return result;
          const before = readFileSync(old);
          result.earlier = folder.save(`${fileName(model)}/${nameOf(key)}.before.png`, before);
          if (judge && checked.png)
            try {
              result.verdict = await askVerdict(
                judge,
                brief.prompt,
                { before, after: checked.png },
                { cwd, effort: values["judge-effort"] },
              );
              console.log(`${model}, ${nameOf(key)}: better is ${result.verdict.winner}`);
            } catch (err) {
              result.failure = `Not judged: ${reasonOf(err)}`;
            }
          return result;
        },
      );

    const results = await withEmptyDir((cwd) => (replay ? drawAgain(cwd, replay) : write(cwd)));
    folder.finish(reportOf(results), { results });
    console.log(`\n${tables(results)}`);
  },
});
