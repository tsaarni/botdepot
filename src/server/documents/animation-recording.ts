/**
 * Makes the recording of an animation: runs its script once for each combination of the reader's
 * choices, within limits, and keeps the result in memory.
 */
import { createHash } from "node:crypto";
import type { Scene } from "../../diagram-next/types.ts";
import {
  type RecordedRun,
  type RecordedStep,
  type Recording,
  recordingLimits,
  recordingProblem,
} from "../../figure/recording.ts";
import { stageSize } from "../../figure/stage.ts";
import type { ArtifactDiagnostic } from "../../protocol/ws-ui.ts";
import { runAnimation } from "./animation-runner.ts";
import { scriptError } from "./animation-script.ts";
import type { RunRequest } from "./animation-worker.ts";

/** The time of one run, and of all runs for one document, so that a file is never long in the check. */
const RUN_MS = 1000;
const DOCUMENT_MS = 3000;
const OUT_OF_TIME = "the scripts of this document take too long";

/** What the scripts of one document have used of their time. */
export interface ScriptBudget {
  spentMs: number;
}
export const scriptBudget = (): ScriptBudget => ({ spentMs: 0 });

/** The diagram that a script starts from, as compiled. */
export interface StartingDiagram {
  svg: string;
  width: number;
  height: number;
  /** Where the picture's top left is in the scene. */
  origin: { x: number; y: number };
  scene: Scene;
}

export interface RecordingResult {
  /** Absent when the script fails, or uses what only a browser has. */
  recording?: Recording;
  diagnostics: ArtifactDiagnostic[];
}

/** Results by a hash of what they were made from, the oldest first. */
const known = new Map<string, RecordingResult>();
/** What `known` holds at most, as characters of JSON. */
const KNOWN_CHARACTERS = 20_000_000;
let knownCharacters = 0;

/**
 * Records `script` on a stage around `diagram`, `height` units high when given. `icons` are the
 * ones it may add. A failure is kept as well, but not when the time of the document ran out.
 */
export async function recordAnimation(
  script: string,
  icons: readonly string[],
  diagram: StartingDiagram | undefined,
  height: number | undefined,
  budget: ScriptBudget,
): Promise<RecordingResult> {
  const { width, height: stageHeight } = stageSize(diagram, height);
  const source = JSON.stringify([script, diagram?.svg, stageHeight, icons]);
  const key = createHash("sha256").update(source).digest("hex");
  const kept = known.get(key);
  if (kept) return kept;
  const stage: Stage = {
    width,
    height: stageHeight,
    offset: { x: 0, y: 0 },
    ...(diagram && {
      scene: diagram.scene,
      offset: {
        x: (width - diagram.width) / 2 - diagram.origin.x,
        y: (stageHeight - diagram.height) / 2 - diagram.origin.y,
      },
    }),
    icons: new Set(icons),
  };
  const result = await recordRuns(script, stage, budget);
  if (typeof result === "string") return { diagnostics: [notChecked(result)] };
  const size = JSON.stringify(result).length;
  if (!known.has(key)) knownCharacters += size;
  known.set(key, result);
  for (const [old, one] of known) {
    if (knownCharacters <= KNOWN_CHARACTERS || old === key) break;
    known.delete(old);
    knownCharacters -= JSON.stringify(one).length;
  }
  return result;
}

type Stage = RunRequest["stage"];

/** The result of all runs, or why there is none now, when another check could end differently. */
async function recordRuns(
  script: string,
  stage: Stage,
  budget: ScriptBudget,
): Promise<RecordingResult | string> {
  const { width, height } = stage;
  const options = new Map<string, string[]>();
  const runs: RecordedRun[] = [];
  const steps: Record<string, RecordedStep> = {};
  const warnings = new Set<string>();
  const failed = (diagnostic: ArtifactDiagnostic): RecordingResult => ({
    diagnostics: [...[...warnings].map(optionWarning), diagnostic],
  });
  // Each entry answers the first options of a run; the run then adds one for each other answer to
  // the options after those.
  const waiting: [option: string, value: string][][] = [[]];
  for (let choices = waiting.shift(); choices; choices = waiting.shift()) {
    const limit = Math.min(RUN_MS, DOCUMENT_MS - budget.spentMs);
    if (limit <= 0) return OUT_OF_TIME;
    const run = await runAnimation({ script, stage, choices: new Map(choices), limit });
    if ("failed" in run) return `the check failed (${run.failed})`;
    const { result, spentMs, options: met, recorded } = run;
    budget.spentMs += spentMs;
    for (const warning of run.warnings) warnings.add(warning);
    if (!result.ok) {
      if ("needs" in result) return failed(notChecked(`the check cannot run ${result.needs}`));
      if (result.late && limit < RUN_MS) return OUT_OF_TIME;
      const chosen = choices.map(([name, value]) => `"${name}" set to "${value}"`).join(" and ");
      const when = chosen && ` This happens with ${chosen}.`;
      return failed(scriptError(result.message + when, result.line));
    }
    Object.assign(steps, recorded.content);
    const answers = met.map(({ name, value }): [string, string] => [name, value]);
    runs.push({ choices: answers, start: recorded.start, steps: recorded.steps });
    for (const [i, { name, values }] of met.entries()) {
      options.set(name, values);
      if (i < choices.length) continue;
      for (const value of new Set(values))
        if (value !== values[0]) waiting.push([...answers.slice(0, i), [name, value]]);
    }
    if (runs.length + waiting.length > recordingLimits.runs)
      return failed(
        notChecked(
          `its options have over ${recordingLimits.runs} combinations. Split the animation, or offer fewer choices`,
        ),
      );
  }
  const recording: Recording = {
    width,
    height,
    options: [...options].map(([name, values]) => ({ name, values })),
    runs,
    steps,
  };
  if (JSON.stringify(recording).length > recordingLimits.characters)
    return failed(notChecked("its recording is too long. Split the animation"));
  const { scene } = stage;
  const drawn = [scene?.shapes, scene?.wires, scene?.frames, scene?.decos].flatMap(
    (all) => all?.flatMap(({ id }) => id ?? []) ?? [],
  );
  const problem = recordingProblem(recording, new Set(drawn));
  if (problem)
    return failed(notChecked(`its recording is not valid. ${problem.replace(/\.$/, "")}`));
  return { recording, diagnostics: [...warnings].map(optionWarning) };
}

const optionWarning = (message: string): ArtifactDiagnostic => ({
  severity: "warning",
  code: "ANIMATION_OPTION",
  message,
});

/** The browser may still play what cannot be recorded, so this is no error. */
export const notChecked = (why: string): ArtifactDiagnostic => ({
  severity: "warning",
  code: "ANIMATION_NOT_CHECKED",
  message: `The script was not checked to its end: ${why}.`,
});
