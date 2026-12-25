/**
 * `pnpm eval:animation`: how well models write animations from the guides, across 10 plain-language
 * briefs that together need most of the calls. A model gets what an agent reads before its first
 * animation, the guides `agent-animation` and `agent-diagram`, and no tools.
 *
 * Asks each model for each brief, feeds the findings of the check back for up to 3 fix rounds, and
 * counts what is wrong in the pictures after each step. Saves each source, the transcript of its
 * rounds, a PNG of every step of every choice, and `stills.mdx` with all of them to
 * `.cache/animation-eval/`, and prints a table. This calls models, which costs money or counts
 * toward the limits of a plan; `--dry-run` only prints how long the prompts are.
 *
 *   pnpm eval:animation [--models sonnet] [--only race,queue] [--runs 1] [--effort low]
 *                       [--max-feedback-rounds 3] [--concurrency 1] [--dry-run]
 *
 * `--replay <run dir>` asks no model: it checks the saved sources of an earlier run again and draws
 * their pictures. Use it to measure a change to the recorder or the check.
 *
 * `--replay <run dir> --judge sonnet` also asks that model, once for each figure, whether the
 * pictures show what the text of the steps says, and writes each "no" to `judge.md`. It sends the
 * pictures at half their size, or whole with `--full-size`; `--only`, `--effort`, and
 * `--concurrency` apply. With `--dry-run` it prints what it would send, and how much, instead.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import ts from "typescript";
import type { Playable } from "../src/figure/recording.ts";
import type { ArtifactDiagnostic } from "../src/protocol/ws-ui.ts";
import { animationStill } from "../src/server/documents/animation-picture.ts";
import { API } from "../src/server/documents/animation-script.ts";
import { compileFigure } from "../src/server/documents/artifacts.ts";
import { type FigureSource, parseFigureContent } from "../src/server/documents/figure-source.ts";
import { stepTextTree } from "../src/server/documents/markdown.ts";
import { getGuide } from "../src/server/prompts/guides.ts";
import {
  askJudge,
  type JudgedStep,
  type JudgeStep,
  judgeParts,
  pictureTokens,
  QUESTIONS,
  type Question,
  questions,
  readJudgement,
} from "./animation-judge.ts";
import { chosenIn, partsOf, type StepFacts, tellSteps, travelText } from "./animation-steps.ts";
import { askModel } from "./ask-model.ts";

interface Brief {
  id: string;
  /** What to explain, in the words of someone who does not know the calls. */
  prompt: string;
  /** Calls that fit the brief. The table lists those that a script does without, `a|b` for either. */
  calls: string;
}

const BRIEFS: readonly Brief[] = [
  {
    id: "protocol",
    calls: "send",
    prompt:
      "Explain how a DNS resolver finds the address of www.example.com with an empty cache. A laptop asks the resolver. The resolver asks a root server, which names the server for .com, then the .com server, which names the server for example.com, and then that server, which has the address. End with the answer at the laptop, and with the address in the cache of the resolver.",
  },
  {
    id: "race",
    calls: "send set together|stagger",
    prompt:
      "Explain a double withdrawal. A bank account holds 100 euros. Two cash machines each check at the same moment whether 80 euros are there, both see 100, and both pay out. Show what each machine believes, what each one writes, and why the bank has lost money at the end.",
  },
  {
    id: "queue",
    calls: "column|row take put|in",
    prompt:
      "Explain a work queue with two workers. Five jobs wait in line. Each idle worker takes the job at the front. One worker crashes in the middle of its job, the job goes back into the queue, and the other worker finishes it. Show the order of the line and the finished jobs all the time.",
  },
  {
    id: "algorithm",
    calls: "row code pointer focus",
    prompt:
      "Explain how to find two numbers in the sorted array 1, 3, 4, 6, 8, 11 that add up to 10, with one index at each end that move toward each other. Show the few lines of code beside the array, which line runs, and where the two indexes are at each comparison.",
  },
  {
    id: "failover",
    calls: "cut|connect tone",
    prompt:
      "Explain how a database cluster recovers when its primary fails. Two applications write to the primary, which copies its changes to two replicas. The primary dies, its heartbeats stop, the replicas notice, one of them becomes the new primary, the applications connect to it, and the old primary comes back as a replica.",
  },
  {
    id: "comparison",
    calls: "option send",
    prompt:
      "Compare two ways for a cache to handle a write, and let the reader switch between them. Write-through stores the value in the cache and in the database before it answers. Write-back answers as soon as the cache has the value, and writes the database later. In both, the cache loses power right after the answer. Show which one loses the value.",
  },
  {
    id: "large-system",
    calls: "zoom",
    prompt:
      "Explain what happens when a customer places an order in a shop of twelve services: web app, mobile app, gateway, login, catalog, search, cart, orders, payment, fraud check, warehouse, and email. Show the whole system first, then come closer for the part where orders, payment, and fraud check work together, then show the whole system again when the warehouse and email get their messages.",
  },
  {
    id: "stream",
    calls: "flow rest",
    prompt:
      "Explain how a load balancer takes a server out of service. Requests stream all the time from the balancer to three servers. One server is about to be updated: new requests stop going to it while the others get more, it finishes what it has, restarts, passes a health check, and gets its share of the stream again.",
  },
  {
    id: "recursion",
    calls: "column put|in take code",
    prompt:
      "Explain how the call stack grows and shrinks when a program computes factorial(4) with a recursive function. Show the function's code, one frame on the stack for each call, and the value that each frame returns to the one below it.",
  },
  {
    id: "window",
    calls: "row|grid brace send",
    prompt:
      "Explain a sliding window. A sender has eight numbered packets for a receiver and may have at most three on the way without a confirmation. Mark the part of the packets that the window covers. Packet 3 is lost: show what the receiver has, why the window cannot move on, and how it moves again after packet 3 is sent once more.",
  },
];

const { values: opts } = parseArgs({
  options: {
    models: { type: "string", default: "sonnet" },
    only: { type: "string" },
    runs: { type: "string", default: "1" },
    effort: { type: "string", default: "low" },
    "max-feedback-rounds": { type: "string", default: "3" },
    concurrency: { type: "string", default: "1" },
    "dry-run": { type: "boolean", default: false },
    replay: { type: "string" },
    judge: { type: "string" },
    "full-size": { type: "boolean", default: false },
  },
});
if (opts.judge !== undefined && !opts.replay)
  throw new Error("--judge needs --replay with the directory of a run.");

const wholeNumber = (name: "runs" | "max-feedback-rounds" | "concurrency", from: number) => {
  const value = Number(opts[name]);
  if (!Number.isInteger(value) || value < from || value > 10)
    throw new Error(`--${name} must be a whole number from ${from} to 10.`);
  return value;
};
const runs = wholeNumber("runs", 1);
const maxFeedbackRounds = wholeNumber("max-feedback-rounds", 0);
const concurrency = wholeNumber("concurrency", 1);
const listOf = (text: string) =>
  text
    .split(",")
    .map((one) => one.trim())
    .filter(Boolean);
const only = opts.only === undefined ? BRIEFS.map(({ id }) => id) : listOf(opts.only);
const unknown = only.filter((id) => !BRIEFS.some((brief) => brief.id === id));
if (unknown.length || !only.length)
  throw new Error(
    `There is no brief "${unknown.join('", "')}". Briefs: ${BRIEFS.map(({ id }) => id).join(", ")}.`,
  );
const briefs = BRIEFS.filter(({ id }) => only.includes(id));

// ---- What a model is asked

function guide(topic: string): string {
  const found = getGuide(topic);
  if (!found) throw new Error(`There is no guide "${topic}".`);
  return `<guide name="${topic}">\n${found.content}\n</guide>`;
}

const SYSTEM =
  "You write animations that explain something, and strictly follow the guides you are given. Answer only with the code blocks of the figure.";

const firstPrompt = (brief: Brief) =>
  [
    "Write an animation for the brief below. Follow the guides, and aim for no findings from the check on the first try.",
    guide("agent-animation"),
    guide("agent-diagram"),
    `<brief>\n${brief.prompt}\n</brief>`,
    "Answer with the content of the `<Diagram>` tag: a ```js block, and before it a ```json block when the figure starts from a diagram. Write nothing outside these blocks.",
  ].join("\n\n");

const fixPrompt = (brief: Brief, answer: string, findings: readonly ArtifactDiagnostic[]) =>
  [
    firstPrompt(brief),
    `<previous_answer>\n${answer}\n</previous_answer>`,
    `The check of the previous answer reports:\n${findings.map(({ severity, message }) => `- ${severity}: ${message}`).join("\n")}`,
    "Fix each of these, and answer with the complete figure.",
  ].join("\n\n");

/** The figure in a model's answer, also from inside a `<Diagram>` tag or with text around it. */
function figureOf(answer: string) {
  const inside = /^~~~+ *mdx?\n([\s\S]*?)^~~~+ *$/m.exec(answer)?.[1] ?? answer;
  const { source, diagnostics } = parseFigureContent(inside);
  return { source, diagnostics: diagnostics.filter(({ code }) => code !== "TEXT_OUTSIDE_BLOCK") };
}

/** A figure as its code blocks, which is how it is saved. */
const written = ({ json, js }: FigureSource) =>
  [
    json !== undefined && `\`\`\`json\n${json}\n\`\`\``,
    js !== undefined && `\`\`\`js\n${js}\n\`\`\``,
  ]
    .filter(Boolean)
    .join("\n\n");

// ---- What is counted

/** What can be wrong in a picture. Each counts once for every picture that has it. */
const DEFECTS = ["overlap", "overflow", "unplaced", "zoom", "width", "other"] as const;
type Defects = Record<(typeof DEFECTS)[number], number>;

/** By the words of the check in `animation-checks.ts`; "other" shows that they have changed. */
function defectOf(message: string): (typeof DEFECTS)[number] {
  if (/lie on each other|has no place/.test(message)) return "unplaced";
  if (/ overlaps /.test(message)) return "overlap";
  if (/does not fit|too small to read/.test(message)) return "overflow";
  if (/the zoom does not show/.test(message)) return "zoom";
  if (/The figure is \d+ units wide/.test(message)) return "width";
  return "other";
}

/** How many pictures a finding is about: "at the start and after steps 2 to 4 and 6" are five. */
function picturesOf(message: string): number {
  const steps = /after steps? ([\d ,andto]+?)(?:, with |\. )/.exec(message)?.[1] ?? "";
  const after = steps
    .split(/, | and /)
    .filter(Boolean)
    .reduce((sum, range) => {
      const [first = 0, last = first] = range.split(" to ").map(Number);
      return sum + last - first + 1;
    }, 0);
  return Math.max(1, after + (/ at the start\b/.test(message) ? 1 : 0));
}

/** What a script uses: the calls by name, and how many places it gives as numbers. */
function readScript(js: string) {
  const calls = new Set<string>();
  let coordinates = 0;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      if (API.includes(name)) calls.add(name);
      if (name === "shape") coordinates += 1;
      if (name === "connect")
        coordinates += node.arguments
          .slice(0, 2)
          .filter(
            (end) => ts.isArrayLiteralExpression(end) || ts.isObjectLiteralExpression(end),
          ).length;
    }
    if (
      (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) &&
      ts.isIdentifier(node.name)
    ) {
      if (node.name.text === "in") calls.add("in");
      // `at` of a cut is a share of the line.
      const isShare = ts.isPropertyAssignment(node) && ts.isNumericLiteral(node.initializer);
      if (node.name.text === "at" && !isShare) coordinates += 1;
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("script.js", js, ts.ScriptTarget.Latest));
  const lines = js.split("\n").filter((line) => line.trim() && !line.trim().startsWith("//"));
  return { calls, coordinates, lines: lines.length };
}

/** One answer of a model, and what the check says. */
interface Attempt {
  /** The figure's code blocks. */
  figure: string;
  diagnostics: ArtifactDiagnostic[];
  errors: number;
  /** Options that do not exist, and calls that do nothing. */
  ignored: number;
  defects: Defects;
  coordinates: number;
  lines: number;
  /** Of the longest run; 0 when nothing was recorded, as `pictures`. */
  steps: number;
  /** After every step of every choice, and before the first. */
  pictures: number;
  /** The calls that fit the brief and are not there. */
  missing: string[];
}

interface Checked {
  attempt: Attempt;
  source: FigureSource;
  playable?: Playable;
}

async function check(answer: string, brief: Brief): Promise<Checked> {
  const { source, diagnostics: problems } = figureOf(answer);
  const diagnostics = [...problems];
  if (source.js === undefined && !problems.length)
    diagnostics.push({
      severity: "error",
      code: "NO_SCRIPT",
      message: "There is no ```js block, so nothing moves. Write the steps in one.",
    });
  let playable: Playable | undefined;
  if (!diagnostics.length) {
    const compiled = await compileFigure({ source, diagnostics: [] }, stepTextTree);
    diagnostics.push(...compiled.diagnostics);
    playable = compiled.animation?.playable as Playable | undefined;
  }
  const defects = Object.fromEntries(DEFECTS.map((kind) => [kind, 0])) as Defects;
  for (const { code, message } of diagnostics)
    if (code === "ANIMATION_PICTURE") defects[defectOf(message)] += picturesOf(message);
  const { calls, coordinates, lines } = readScript(source.js ?? "");
  const steps = playable?.recording.runs.map((run) => run.steps.length) ?? [];
  return {
    source,
    ...(playable && { playable }),
    attempt: {
      figure: written(source),
      diagnostics,
      errors: diagnostics.filter(({ severity }) => severity === "error").length,
      ignored: diagnostics.filter(({ code }) => code === "ANIMATION_OPTION").length,
      defects,
      coordinates,
      lines,
      steps: Math.max(0, ...steps),
      pictures: steps.reduce((sum, count) => sum + count + 1, 0),
      missing: brief.calls
        .split(" ")
        .filter((either) => !either.split("|").some((name) => calls.has(name))),
    },
  };
}

// ---- Running it

interface CaseResult {
  model: string;
  brief: string;
  run: number;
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
interface StepReport extends StepFacts {
  /** Its picture equals the one before. */
  isSame: boolean;
}

interface Judged {
  model: string;
  outputTokens: number;
  costUsd: number;
  steps: JudgedStep[];
  /** Why there are no steps. */
  failure?: string;
}

const root = process.cwd();
const outDir = path.join(
  root,
  ".cache",
  "animation-eval",
  `run-${new Date().toISOString().replace(/[:.]/g, "-")}`,
);
const fileName = (text: string) => text.replace(/[^a-zA-Z0-9._-]+/g, "_");
const nameOf = ({ brief, run }: { brief: string; run: number }) =>
  run > 1 ? `${brief}-r${run}` : brief;

/**
 * Saves the picture after every step of every choice, and returns the document section with them
 * and what the recording tells about each step.
 */
async function saveStills(folder: string, { source, playable }: Checked) {
  if (!playable) return { section: "Nothing was recorded.\n" };
  const { recording } = playable;
  const lines: string[] = [];
  const steps: StepReport[] = [];
  const parts = await partsOf(source.json);
  mkdirSync(folder, { recursive: true });
  for (const run of recording.runs) {
    const chosen = chosenIn(run);
    if (chosen) lines.push(`**${chosen}**`);
    const facts = tellSteps(recording, run, parts);
    let before: Uint8Array | undefined;
    for (let step = 0; step <= run.steps.length; step++) {
      const { data } = await animationStill(recording, source.json, {
        step,
        choices: new Map(run.choices),
        theme: "light",
        format: "png",
      });
      const file = path.join(folder, fileName(`${chosen && `${chosen}-`}step-${step}.png`));
      writeFileSync(file, data);
      const told = facts[step - 1];
      const isSame = before !== undefined && Buffer.from(before).equals(data);
      before = data;
      lines.push(`${step}. ${told?.text ?? "Before the steps."}`);
      if (told) {
        steps.push({ ...told, isSame });
        const notes = [
          ...told.travelled.map((one) => `Travelled: ${travelText(one)}.`),
          ...(isSame ? ["**The picture equals the one before.**"] : []),
          ...(told.vanished ? ["**The picture shows nothing of this step.**"] : []),
        ];
        if (notes.length) lines.push(notes.map((note) => `- ${note}`).join("\n"));
      }
      lines.push(`![Step ${step}](${path.relative(outDir, file)})`);
    }
  }
  return { section: `${lines.join("\n\n")}\n`, steps };
}

/** The part of `stills.mdx` for each case. */
const sections = new Map<CaseResult, string>();

/** Asks for one brief until the check has no findings or the rounds are over. */
async function runCase(model: string, brief: Brief, run: number, cwd: string): Promise<CaseResult> {
  const result: CaseResult = {
    model,
    brief: brief.id,
    run,
    attempts: [],
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
  };
  const answers: string[] = [];
  let last: Checked | undefined;
  while (result.attempts.length <= maxFeedbackRounds) {
    const prompt = last
      ? fixPrompt(brief, last.attempt.figure || (answers.at(-1) ?? ""), last.attempt.diagnostics)
      : firstPrompt(brief);
    try {
      const reply = await askModel(model, prompt, { cwd, system: SYSTEM, effort: opts.effort });
      result.inputTokens += reply.inputTokens;
      result.outputTokens += reply.outputTokens;
      result.costUsd += reply.costUsd;
      answers.push(reply.text);
      last = await check(reply.text, brief);
    } catch (err) {
      result.failure = reasonOf(err);
      break;
    }
    result.attempts.push(last.attempt);
    if (!last.attempt.diagnostics.length) break;
  }
  await save(result, last, { answers });
  return result;
}

const reasonOf = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).replace(/\s+/g, " ").slice(0, 300);

/** Saves a case: its last figure, its transcript, and its pictures. */
async function save(result: CaseResult, last: Checked | undefined, more: object = {}) {
  const base = path.join(outDir, fileName(result.model), nameOf(result));
  mkdirSync(path.dirname(base), { recursive: true });
  if (last) writeFileSync(`${base}.md`, `${last.attempt.figure}\n`);
  let pictures = "";
  try {
    if (last) {
      const { section, steps } = await saveStills(base, last);
      pictures = section;
      if (steps) result.steps = steps;
    }
  } catch (err) {
    result.failure ??= `The pictures could not be drawn: ${reasonOf(err)}`;
  }
  writeFileSync(`${base}.transcript.json`, JSON.stringify({ ...result, ...more }, null, 2));
  const failure = result.failure && `Cut short: ${result.failure}\n\n`;
  sections.set(result, `## ${result.model}: ${nameOf(result)}\n\n${failure ?? ""}${pictures}`);
}

/** The figures that a run saved, for the briefs that were asked for. */
function* savedFigures(dir: string) {
  for (const { name: model } of readdirSync(dir, { withFileTypes: true }).filter((one) =>
    one.isDirectory(),
  ))
    for (const file of readdirSync(path.join(dir, model))) {
      const [, id, run = "1"] = /^(.+?)(?:-r(\d+))?\.md$/.exec(file) ?? [];
      const brief = briefs.find((one) => one.id === id);
      if (!brief) continue;
      const figure = readFileSync(path.join(dir, model, file), "utf8");
      yield { model, brief, run: Number(run), figure };
    }
}

/** Checks the saved figures of an earlier run again, and has them judged when that was asked for. */
async function replay(dir: string): Promise<CaseResult[]> {
  const cases = [...savedFigures(dir)];
  return inParallel(cases, async ({ model, brief, run, figure }) => {
    const none = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
    const result: CaseResult = { model, brief: brief.id, run, attempts: [], ...none };
    let last: Checked | undefined;
    try {
      last = await check(figure, brief);
      result.attempts.push(last.attempt);
    } catch (err) {
      result.failure = reasonOf(err);
    }
    if (opts.judge && last?.playable) result.judged = await judge(opts.judge, last, result);
    await save(result, last);
    return result;
  });
}

/** Does `work` for each of `jobs`, as many at a time as asked for, and keeps their order. */
async function inParallel<T, R>(jobs: readonly T[], work: (job: T, i: number) => Promise<R>) {
  const results = new Array<R>(jobs.length);
  const waiting = jobs.entries();
  const run = async () => {
    for (const [i, job] of waiting) results[i] = await work(job, i);
  };
  await Promise.all(Array.from({ length: concurrency }, run));
  return results;
}

/** Runs `use` with an empty directory outside the repository, so that an agent finds no instructions of this project. */
async function withEmptyDir<T>(use: (cwd: string) => Promise<T>): Promise<T> {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "botdepot-animation-eval-"));
  try {
    return await use(cwd);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// ---- The judge

/** The steps of a figure as the judge gets them. What several choices share is there once. */
async function judgeSteps({ source, playable }: Checked): Promise<JudgeStep[]> {
  if (!playable) return [];
  const { recording } = playable;
  const parts = await partsOf(source.json);
  const seen = new Set<string>();
  const steps: JudgeStep[] = [];
  for (const [i, run] of recording.runs.entries()) {
    const facts = tellSteps(recording, run, parts);
    for (let step = 0; step <= run.steps.length; step++) {
      const soFar = [run.start, ...run.steps.slice(0, step)].join();
      if (seen.has(soFar)) continue;
      seen.add(soFar);
      const { data, width, height } = await animationStill(recording, source.json, {
        step,
        choices: new Map(run.choices),
        theme: "light",
        format: "png",
        ...(!opts["full-size"] && { width: Math.round(recording.width) }),
      });
      const told = facts[step - 1];
      const key = `${recording.runs.length > 1 ? `${i + 1}.` : ""}${step}`;
      steps.push({
        key,
        chosen: chosenIn(run),
        png: data,
        width,
        height,
        ...(told && { facts: told }),
      });
    }
  }
  return steps;
}

/** Asks about one figure, and saves the answer as it came. */
async function judge(model: string, last: Checked, result: CaseResult): Promise<Judged> {
  const judged: Judged = { model, outputTokens: 0, costUsd: 0, steps: [] };
  let text = "";
  try {
    const steps = await judgeSteps(last);
    if (!steps.some(({ facts }) => facts)) throw new Error("The animation has no steps.");
    const reply = await withEmptyDir((cwd) => askJudge(model, steps, { cwd, effort: opts.effort }));
    text = reply.text;
    judged.outputTokens = reply.outputTokens;
    judged.costUsd = reply.costUsd;
    judged.steps = readJudgement(
      text,
      steps.flatMap(({ key, facts }) => (facts ? [key] : [])),
    );
  } catch (err) {
    judged.failure = reasonOf(err);
  }
  const base = path.join(outDir, fileName(result.model), nameOf(result));
  mkdirSync(path.dirname(base), { recursive: true });
  writeFileSync(`${base}.judge.txt`, `${text}\n`);
  console.log(
    `${result.model}, ${nameOf(result)}: ${judged.failure ?? `judged ${judged.steps.length} steps`}`,
  );
  return judged;
}

/** Prints what the judge would get, and sends nothing. */
async function showRequests(dir: string) {
  const sum = { characters: 0, pictures: 0, tokens: 0 };
  for (const { model, brief, run, figure } of savedFigures(dir)) {
    const steps = await judgeSteps(await check(figure, brief));
    const title = `${model}, ${nameOf({ brief: brief.id, run })}`;
    if (!steps.some(({ facts }) => facts)) {
      console.log(`===== ${title}: there are no steps, so nothing is sent\n`);
      continue;
    }
    const pictures = steps.map(({ width, height }) => `[picture, ${width} × ${height} pixels]`);
    let shown = 0;
    const parts = judgeParts(steps).map((part) => ("text" in part ? part.text : pictures[shown++]));
    const characters = judgeParts(steps).reduce(
      (all, part) => all + ("text" in part ? part.text.length : 0),
      0,
    );
    const tokens = steps.reduce((all, step) => all + pictureTokens(step), 0);
    console.log(
      `===== ${title}: ${characters} characters and ${steps.length} pictures of about ${tokens} tokens\n\n${parts.join("\n\n")}\n`,
    );
    sum.characters += characters;
    sum.pictures += steps.length;
    sum.tokens += tokens;
  }
  console.log(
    `===== In all ${sum.characters} characters and ${sum.pictures} pictures of about ${sum.tokens} tokens. Nothing was sent.`,
  );
}

/** Every "no" of the judge with its reason, and the figures it did not judge. */
function judgeReport(results: readonly CaseResult[]): string {
  const judged = results.flatMap(({ judged, ...one }) => (judged ? [{ ...one, judged }] : []));
  const failed = judged.filter(({ judged }) => judged.failure);
  const faults = judged.flatMap(({ judged, ...one }) => {
    const found = judged.steps.flatMap((step) =>
      questions.flatMap((id) =>
        step[id].answer === "no" ? [`- **Step ${step.key}, ${id}:** ${step[id].reason}`] : [],
      ),
    );
    return found.length ? [`## ${one.model}: ${nameOf(one)}\n\n${found.join("\n")}`] : [];
  });
  return [
    `# What ${opts.judge} found`,
    `Each point is a question that it answered with "no":\n\n${questions.map((id) => `- **${id}:** ${QUESTIONS[id]}`).join("\n")}`,
    ...(faults.length ? faults : ['There is no "no".']),
    ...(failed.length
      ? [
          `## Not judged\n\n${failed.map((one) => `- ${one.model}, ${nameOf(one)}: ${one.judged.failure}`).join("\n")}`,
        ]
      : []),
    "",
  ].join("\n\n");
}

// ---- The tables

/** The numbers of a case or of several, with the first answer and the last. */
function row(results: readonly CaseResult[]): string {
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
    ...(opts.judge
      ? [
          ...questions.map(judgedNo),
          results.filter(({ judged }) => !judged || judged.failure).length,
          `$${total(({ judged }) => judged?.costUsd ?? 0).toFixed(3)}`,
        ]
      : []),
  ].join(" | ");
}
const COLUMNS =
  "Clean | Answers | Errors | Overlap | Overflow | Unplaced | Other | Pictures | Steps | Lines | Coordinates | Same | Vanished | Without | Output tokens | Cost" +
  (opts.judge ? " | Direction no | State no | Agrees no | Not judged | Judge cost" : "");
const RULE = `---:|${"---:|".repeat(12)}---|---:|---:|${opts.judge ? "---:|".repeat(5) : ""}`;

function summary(results: readonly CaseResult[]): string {
  const failed = results.filter(({ failure }) => failure);
  return [
    "# Animation eval",
    "",
    "Overlap, Overflow, Unplaced, and most of Other count each finding once for every picture that has it, so compare them with Pictures. `3 → 0` is the first answer and the last. Clean is without any finding at the end, and Without are calls that fit the brief and are not in the last script. Same are pictures that equal the one before, and Vanished are messages taken in by `into` in a step that changes nothing else in the picture; neither makes a figure less clean. The check reports at most 10 findings in pictures at a time, and one that several choices share only for the first of them.",
    "",
    ...(opts.judge
      ? [
          `The last columns are from ${opts.judge}, which \`judge.md\` explains: \`1/6\` is one step with the answer "no" of six that the question applies to. They do not make a figure less clean.`,
          "",
        ]
      : []),
    `| Model | Brief | ${COLUMNS} |`,
    `|---|---|${RULE}`,
    ...results.map((one) => `| ${one.model} | ${nameOf(one)} | ${row([one])} |`),
    "",
    "## All briefs",
    "",
    `| Model | ${COLUMNS} |`,
    `|---|${RULE}`,
    ...[...new Set(results.map(({ model }) => model))].map(
      (model) => `| ${model} | ${row(results.filter((one) => one.model === model))} |`,
    ),
    ...(failed.length ? ["", "## Cut short", ""] : []),
    ...failed.map((one) => `- ${one.model}, ${nameOf(one)}: ${one.failure}`),
    "",
  ].join("\n");
}

if (opts["dry-run"]) {
  if (opts.judge && opts.replay) await showRequests(opts.replay);
  else
    for (const brief of briefs)
      console.log(`${brief.id.padEnd(14)} ${firstPrompt(brief).length} characters`);
  process.exit(0);
}

mkdirSync(outDir, { recursive: true });
console.log(`Output: ${outDir}`);
let results: CaseResult[];
if (opts.replay) results = await replay(opts.replay);
else {
  const jobs = listOf(opts.models).flatMap((model) =>
    Array.from({ length: runs }, (_, i) => briefs.map((brief) => ({ model, brief, run: i + 1 }))),
  );
  const all = jobs.flat();
  results = await withEmptyDir((cwd) =>
    inParallel(all, async ({ model, brief, run }, i) => {
      const result = await runCase(model, brief, run, cwd);
      const left = result.attempts.at(-1)?.diagnostics.length;
      console.log(
        `[${i + 1}/${all.length}] ${model}, ${nameOf(result)}: ${result.failure ?? `${result.attempts.length} answers, ${left} findings left`}`,
      );
      return result;
    }),
  );
}

const text = summary(results);
writeFileSync(path.join(outDir, "summary.md"), text);
writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(results, null, 2));
if (opts.judge) writeFileSync(path.join(outDir, "judge.md"), judgeReport(results));
writeFileSync(
  path.join(outDir, "stills.mdx"),
  `# Pictures after each step\n\n${results.map((one) => sections.get(one)).join("\n")}`,
);
console.log(`\n${text}`);
