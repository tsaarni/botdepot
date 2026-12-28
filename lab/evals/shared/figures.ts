/**
 * What the evals share in which models write figures: a brief, the rounds in which a model fixes
 * what the check finds, and the figures that an earlier run saved.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { splitFrontmatter } from "../../../src/server/base/frontmatter.ts";
import { type AskOptions, askModel, type ModelReply } from "./ask-model.ts";
import type { Case } from "./define-eval.ts";
import { reasonOf } from "./jobs.ts";

/** A case that asks for a figure, in the words of someone who does not know how to write one. */
export interface Brief {
  id: string;
  prompt: string;
  /** The frontmatter of the case, which the model does not get. */
  fields: ReadonlyMap<string, string>;
}

export function briefOf({ id, text }: Case): Brief {
  const parts = splitFrontmatter(text);
  return { id, prompt: parts?.body ?? text.trim(), fields: parts?.fields ?? new Map() };
}

/** What a model wrote for one brief, for the `run`th time, from 1. */
export interface FigureKey {
  model: string;
  brief: string;
  run: number;
}

/** The brief, with the run when it is not the first. */
export const nameOf = ({ brief, run }: { brief: string; run: number }) =>
  run > 1 ? `${brief}-r${run}` : brief;

/** One job for each of `models`, runs, and briefs. */
export const figureJobs = (models: readonly string[], runs: number, briefs: readonly Brief[]) =>
  models.flatMap((model) =>
    Array.from({ length: runs }, (_, i) =>
      briefs.map((brief) => ({ model, brief, run: i + 1 })),
    ).flat(),
  );

/** One answer of a model and what the check says about it. */
export interface Round<C> {
  reply: ModelReply;
  checked: C;
}

export interface Writing<C> {
  /** The first answer, then one for each fix round. */
  rounds: Round<C>[];
  /** What ended it early: the model gave no answer, or its figure broke the check. */
  failure?: string;
}

/**
 * Asks `model` for a figure, and to fix it until the check has no findings, at most `fixRounds`
 * times. `prompt` gets the round before, and none at first.
 */
export async function writeFigure<C extends { diagnostics: readonly unknown[] }>(
  model: string,
  fixRounds: number,
  options: AskOptions,
  prompt: (last: Round<C> | undefined) => string,
  check: (answer: string) => Promise<C>,
): Promise<Writing<C>> {
  const rounds: Round<C>[] = [];
  while (rounds.length <= fixRounds) {
    try {
      const reply = await askModel(model, prompt(rounds.at(-1)), options);
      const checked = await check(reply.text);
      rounds.push({ reply, checked });
      if (!checked.diagnostics.length) break;
    } catch (err) {
      return { rounds, failure: reasonOf(err) };
    }
  }
  return { rounds };
}

/** The figures that a run saved as `<model>/<name>.<extension>`, for `briefs`. */
export function savedFigures(dir: string, extension: string, briefs: readonly Brief[]) {
  const models = readdirSync(dir, { withFileTypes: true }).filter((one) => one.isDirectory());
  return models.flatMap(({ name: model }) =>
    readdirSync(path.join(dir, model)).flatMap((file) => {
      const [, id, run = "1"] =
        new RegExp(`^([^.]+?)(?:-r(\\d+))?\\.${extension}$`).exec(file) ?? [];
      const brief = briefs.find((one) => one.id === id);
      if (!brief) return [];
      const figure = readFileSync(path.join(dir, model, file), "utf8");
      return [{ model, brief, run: Number(run), figure }];
    }),
  );
}
