/**
 * The thread that `animation-runner.ts` starts. It says `ready` once, and then answers each
 * `RunRequest` with a `RunAnswer`.
 */
import { parentPort } from "node:worker_threads";
import type { Bounds } from "../../figure/curve.ts";
import { Arguments, ScriptError } from "./animation-arguments.ts";
import { checkRun, type Finding } from "./animation-checks.ts";
import {
  AnimationRecorder,
  type AnimationStage,
  type RecordedStage,
} from "./animation-recorder.ts";
import { type RunResult, runInSandbox } from "./animation-sandbox.ts";
import { callVerb } from "./animation-verbs.ts";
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
  recorded: RecordedStage;
  options: AnimationRecorder["options"];
  warnings: string[];
  /** What is wrong with the pictures of a run that ended well, and what they cover of the stage. */
  findings: Finding[];
  content: Bounds;
}

/** The checks of a run that failed. */
const NOTHING: Pick<RunAnswer, "findings" | "content"> = {
  findings: [],
  content: { x1: 0, y1: 0, x2: 0, y2: 0 },
};

/**
 * Runs the script, and once more when something got larger after others were placed beside it, or
 * something came to a note: the second run knows every size and what comes from the start.
 */
async function record({ script, stage, choices, limit }: RunRequest): Promise<RunAnswer> {
  const started = performance.now();
  const spent = () => performance.now() - started;
  const run = async (sizes?: AnimationRecorder["sizes"]) => {
    const recorder = new AnimationRecorder(
      { ...stage, measure: fontMeasure().measure },
      choices,
      sizes,
    );
    const result = await runInSandbox(script, Math.max(1, limit - spent()), (name, args) => {
      if (!Array.isArray(args)) throw new ScriptError(`${name}() got no arguments.`);
      return callVerb(recorder, new Arguments(name, args, recorder.warnings, recorder.isOne));
    });
    return { recorder, result };
  };
  let { recorder, result } = await run();
  const isLearned = recorder.outgrown.size > 0 || recorder.crowded.size > 0;
  if (result.ok && isLearned) ({ recorder, result } = await run(recorder.sizes));
  const recorded = recorder.result();
  const { findings, content } = result.ok ? checkRun(recorder.toCheck()) : NOTHING;
  for (const id of recorder.outgrown)
    findings.push({
      key: `size ${id}`,
      problem: `The size of "${id}" depends on where things are, so what is beside it may be covered`,
      advice: `Give it a fixed \`size\` or \`slots\`.`,
      stills: [],
    });
  const { options, warnings } = recorder;
  return {
    result,
    spentMs: spent(),
    recorded,
    options,
    warnings: [...warnings],
    findings,
    content,
  };
}

parentPort?.on("message", async (request: RunRequest) =>
  parentPort?.postMessage(await record(request)),
);
parentPort?.postMessage("ready");
