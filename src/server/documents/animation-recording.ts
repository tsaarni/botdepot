/**
 * Makes the recording of an animation: runs its script once for each combination of the reader's
 * choices, within limits, and keeps the result in memory.
 */
import { createHash } from "node:crypto";
import type { Scene } from "../../diagram-next/types.ts";
import type { Bounds } from "../../figure/curve.ts";
import {
  type RecordedRun,
  type RecordedStep,
  type Recording,
  recordingLimits,
} from "../../figure/recording.ts";
import { recordingProblem } from "../../figure/recording-check.ts";
import { maxStageHeight, shownPart, stageSize } from "../../figure/stage.ts";
import type { ArtifactDiagnostic } from "../../protocol/ws-ui.ts";
import { type Finding, stillsText } from "./animation-checks.ts";
import { coordinate } from "./animation-path.ts";
import { runAnimation } from "./animation-runner.ts";
import { scriptError } from "./animation-script.ts";
import type { StartingDiagram } from "./animation-stage.ts";
import { fitViews, outOfView } from "./animation-view.ts";
import type { RunRequest } from "./animation-worker.ts";

/** The time of one run, and of all runs for one document, so that a file is never long in the check. */
const RUN_MS = 1000;
const DOCUMENT_MS = 3000;
const OUT_OF_TIME = "the scripts of this document take too long";

/** What the scripts of one document have used of their time. */
export interface ScriptBudget {
  spentMs: number;
  /** Nobody waits for the result, so its runs let those of all others go first. */
  inBackground?: true;
}
export const scriptBudget = (): ScriptBudget => ({ spentMs: 0 });

/** How many recordings somebody waits for, and what to call when there are none. */
let awaited = 0;
let whenQuiet: (() => void)[] = [];

async function untilQuiet(): Promise<void> {
  while (awaited) await new Promise<void>((resolve) => whenQuiet.push(resolve));
}

/** Runs `record`, before the runs of any recording in the background that have not started. */
async function ahead<T>(record: () => Promise<T>): Promise<T> {
  awaited += 1;
  try {
    return await record();
  } finally {
    awaited -= 1;
    if (!awaited) {
      for (const go of whenQuiet) go();
      whenQuiet = [];
    }
  }
}

export interface RecordingResult {
  /** Absent when the script fails. */
  recording?: Recording;
  diagnostics: ArtifactDiagnostic[];
}

/** Results by a hash of what they were made from, the oldest first. */
const known = new Map<string, RecordingResult>();
/** What `known` holds at most, as characters of JSON. */
const KNOWN_CHARACTERS = 20_000_000;
let knownCharacters = 0;

/**
 * Records `script` on a stage around `diagram`. `icons` are the ones it may add. A failure is kept
 * as well, but not when the time of the document ran out.
 */
export async function recordAnimation(
  script: string,
  icons: readonly string[],
  diagram: StartingDiagram | undefined,
  budget: ScriptBudget,
): Promise<RecordingResult> {
  const { width, height } = stageSize(diagram);
  const source = JSON.stringify([script, diagram?.svg, icons]);
  const key = createHash("sha256").update(source).digest("hex");
  const kept = known.get(key);
  if (kept) return kept;
  const stage: Stage = {
    width,
    height,
    offset: { x: 0, y: 0 },
    edges: diagram?.edges ?? [],
    ...(diagram && {
      scene: diagram.scene,
      offset: {
        x: (width - diagram.width) / 2 - diagram.origin.x,
        y: (height - diagram.height) / 2 - diagram.origin.y,
      },
    }),
    icons: new Set(icons),
  };
  const record = () => recordRuns(script, stage, diagram, budget);
  const result = await (budget.inBackground ? record() : ahead(record));
  if (typeof result === "string") return { diagnostics: [notRecorded(result)] };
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
  diagram: StartingDiagram | undefined,
  budget: ScriptBudget,
): Promise<RecordingResult | string> {
  const { offset } = stage;
  const content: Bounds = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
  const drawn: Recording["drawn"] = {};
  const edges: Recording["edges"] = {};
  /** Each finding as the first run with it has it. */
  const findings = new Map<string, Finding & { when: string }>();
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
    if (budget.inBackground) await untilQuiet();
    const run = await runAnimation({ script, stage, choices: new Map(choices), limit });
    if ("failed" in run) return `the check failed (${run.failed})`;
    const { result, spentMs, options: met, recorded } = run;
    budget.spentMs += spentMs;
    for (const warning of run.warnings) warnings.add(warning);
    if (!result.ok) {
      if (result.late && limit < RUN_MS) return OUT_OF_TIME;
      const chosen = chosenText(choices);
      const when = chosen && ` This happens with ${chosen}.`;
      return failed(scriptError(result.message + when, result.line));
    }
    Object.assign(steps, recorded.content);
    Object.assign(drawn, recorded.drawn);
    Object.assign(edges, recorded.edges);
    content.x1 = Math.min(content.x1, run.content.x1);
    content.y1 = Math.min(content.y1, run.content.y1);
    content.x2 = Math.max(content.x2, run.content.x2);
    content.y2 = Math.max(content.y2, run.content.y2);
    for (const finding of run.findings)
      if (!findings.has(finding.key))
        findings.set(finding.key, { ...finding, when: chosenText(choices) });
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
        scriptError(
          `The options have over ${recordingLimits.runs} combinations. Split the animation, or offer fewer choices.`,
        ),
      );
  }
  const shown = shownPart(diagram, content);
  const { height } = shown;
  if (height > maxStageHeight)
    return failed(
      scriptError(
        `The animation is ${height} units high, and at most ${maxStageHeight} show. Place things \`rightOf\` others, or split it.`,
      ),
    );
  const recording: Recording = {
    ...shown,
    offset: [coordinate(offset.x), coordinate(offset.y)],
    drawn,
    edges,
    options: [...options].map(([name, values]) => ({ name, values: [...new Set(values)] })),
    runs,
    steps,
  };
  fitViews(recording);
  for (const [i, run] of runs.entries())
    for (const finding of outOfView(recording, i))
      if (!findings.has(finding.key))
        findings.set(finding.key, { ...finding, when: i ? chosenText(run.choices) : "" });
  if (JSON.stringify(recording).length > recordingLimits.characters)
    return failed(scriptError("The animation is too long to record. Split it."));
  const problem = recordingProblem(recording, drawnIds(stage.scene));
  if (problem) return `its recording is not valid. ${problem.replace(/\.$/, "")}`;
  const found = [...findings.values()].slice(0, MOST_FINDINGS).map(pictureWarning);
  return { recording, diagnostics: [...[...warnings].map(optionWarning), ...found] };
}

/** An author fixes these first; the next check then shows what is left. */
const MOST_FINDINGS = 10;

const chosenText = (choices: readonly [option: string, value: string][]) =>
  choices.map(([name, value]) => `"${name}" set to "${value}"`).join(" and ");

function pictureWarning({ problem, advice, stills, when }: Finding & { when: string }) {
  const where = [stillsText(stills), when && `with ${when}`].filter(Boolean).join(", ");
  return {
    severity: "warning",
    code: "ANIMATION_PICTURE",
    message: `${problem}${where && ` ${where}`}. ${advice}`,
  } as const;
}

const optionWarning = (message: string): ArtifactDiagnostic => ({
  severity: "warning",
  code: "ANIMATION_OPTION",
  message,
});

/** The ids of everything in a diagram. */
export const drawnIds = (scene: Scene | undefined): Set<string> =>
  new Set(
    [scene?.shapes, scene?.wires, scene?.frames, scene?.decos].flatMap(
      (all) => all?.flatMap(({ id }) => id ?? []) ?? [],
    ),
  );

/** The script may be right, but something else kept it from being recorded now. */
const notRecorded = (why: string): ArtifactDiagnostic => ({
  severity: "error",
  code: "ANIMATION_NOT_RECORDED",
  message: `The animation could not be recorded: ${why}.`,
});
