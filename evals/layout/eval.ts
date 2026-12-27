/**
 * How well the diagram compiler lays out and draws fixed sources. They stay the same, so a change
 * in the result comes from the compiler. Code counts the faults that we know. A judge can also
 * review each picture as an exacting layout designer, and name the faults that several share.
 */
import { withEmptyDir } from "../lib/ask-model.ts";
import { defineEval } from "../lib/define-eval.ts";
import { countDefects, geometryOf } from "../lib/diagram-defects.ts";
import { inParallel, reasonOf } from "../lib/jobs.ts";
import { commonOptions, judgeOptions, wholeNumber } from "../lib/options.ts";
import { askReview, askThemes, reviewParts, type Theme } from "./judge.ts";
import { draw } from "./picture.ts";
import { type CaseResult, countsTable, reportOf } from "./report.ts";

export default defineEval({
  options: {
    ...commonOptions,
    ...judgeOptions,
    /** Also sends enlarged parts of each picture, which show the smallest faults. */
    "close-ups": { type: "boolean", default: false },
  },
  async run({ values, cases, folder }) {
    const concurrency = wholeNumber(values, "concurrency", 1);
    const { judge, "judge-effort": effort } = values;
    const drawn = await Promise.all(
      cases.map(async (one) => {
        const { scene, diagnostics, whole, closeUps } = await draw(one, values["close-ups"]);
        const result: CaseResult = {
          id: one.id,
          defects: countDefects(geometryOf(scene)),
          diagnostics: diagnostics.map(({ severity, message }) => `${severity}: ${message}`),
        };
        return { result, whole, closeUps };
      }),
    );
    if (values["dry-run"]) {
      const [text] = reviewParts(new Uint8Array(), drawn[0]?.closeUps ?? []);
      if (text && "text" in text) console.log(`${text.text}\n`);
      for (const { result, closeUps } of drawn)
        console.log(`${result.id}: ${closeUps.length + 1} pictures`);
      return;
    }
    for (const { result, whole, closeUps } of drawn) {
      folder.save(`${result.id}.png`, whole);
      for (const [i, png] of closeUps.entries())
        folder.save(`${result.id}-close-up-${i + 1}.png`, png);
    }

    let themes: Theme[] = [];
    let costUsd = 0;
    if (judge)
      await withEmptyDir(async (cwd) => {
        await inParallel(drawn, concurrency, async ({ result, whole, closeUps }) => {
          try {
            const parts = reviewParts(whole, closeUps);
            const { review, reply } = await askReview(judge, parts, { cwd, effort });
            result.review = review;
            costUsd += reply.costUsd;
            console.log(`${result.id}: ${review.notes.length} notes`);
          } catch (err) {
            result.failure = reasonOf(err);
            console.log(`${result.id}: ${result.failure}`);
          }
        });
        const reviews = new Map(
          drawn.flatMap(({ result: { id, review } }) => (review ? [[id, review]] : [])),
        );
        if (reviews.size < 2) return;
        try {
          const shared = await askThemes(judge, reviews, { cwd, effort });
          themes = shared.themes;
          costUsd += shared.reply.costUsd;
        } catch (err) {
          console.log(`No shared faults: ${reasonOf(err)}`);
        }
      });

    const results = drawn.map(({ result }) => result);
    folder.finish(reportOf(results, themes), { results, themes, judge, costUsd });
    console.log(`\n${countsTable(results)}\n`);
    for (const { id, diagnostics } of results)
      for (const one of diagnostics) console.log(`${id}: ${one}`);
    for (const { title, cases: ids } of themes) console.log(`- ${title} (${ids.join(", ")})`);
    if (costUsd) console.log(`Cost at list prices: $${costUsd.toFixed(2)}`);
  },
});
