/**
 * The thread that `animation-runner.ts` starts. It says `ready` once, and then answers each
 * `RunRequest` with a `RunAnswer`.
 */
import { parentPort } from "node:worker_threads";
import type { RecordedStep } from "../../figure/recording.ts";
import { AnimationRecorder, type AnimationStage } from "./animation-recorder.ts";
import { type RunResult, runInSandbox } from "./animation-sandbox.ts";
import { fontMeasure } from "./font-measure.ts";

export interface RunRequest {
  script: string;
  stage: Omit<AnimationStage, "measure">;
  /** The answers to the script's options, by name. */
  choices: ReadonlyMap<string, string>;
  /** How long the run may take, in milliseconds. */
  limit: number;
}

export interface RunAnswer {
  result: RunResult;
  spentMs: number;
  /** What the run recorded until it ended: the hashes of its first picture and steps, and all of them. */
  recorded: { start: string; steps: string[]; content: Record<string, RecordedStep> };
  options: AnimationRecorder["options"];
  warnings: string[];
}

parentPort?.on("message", async ({ script, stage, choices, limit }: RunRequest) => {
  const recorder = new AnimationRecorder({ ...stage, measure: fontMeasure().measure }, choices);
  const started = performance.now();
  const result = await runInSandbox(script, stage, limit, (name, args) =>
    recorder.call(name, args),
  );
  const answer: RunAnswer = {
    result,
    spentMs: performance.now() - started,
    recorded: recorder.result(),
    options: recorder.options,
    warnings: [...recorder.warnings],
  };
  parentPort?.postMessage(answer);
});
parentPort?.postMessage("ready");
