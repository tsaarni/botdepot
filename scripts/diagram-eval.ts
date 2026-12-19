/**
 * `pnpm eval:diagram`: how well models write JSON diagrams from the `diagram` guide, across 8
 * plain-language briefs, using `claude -p --output-format json` (or `agy` for Gemini models).
 *
 * Runs each brief x model in a temp directory outside the repository, feeds compiler diagnostics
 * (including unresolved `<Step focus>` ids) back for up to 3 fix rounds, counts picture defects
 * (crossings, edges through shapes, label overlaps), saves sources, PNGs, and transcripts to
 * `.cache/diagram-eval/`, and prints a table.
 *
 *   pnpm eval:diagram [--models sonnet] [--only components,timeline] [--runs 1]
 *                     [--max-feedback-rounds 3] [--concurrency 1] [--dry-run]
 *
 * `--rerender <run dir>[,<run dir>...]` skips the writing agents: it recompiles the sources saved
 * in earlier runs with the current compiler, counts defects again, and asks a judge model to
 * compare each earlier picture with the new one, unlabeled and in random order. Use it to measure
 * a compiler change without paying for new diagrams. It also writes `compare.mdx` with each pair
 * side by side. `--judge none` skips the judge.
 */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { compileNextPicture } from "../src/server/picture.ts";

interface Brief {
  id: string;
  title: string;
  /** Whether the agent should also write `<Step focus="...">` walkthrough tags. */
  steps: boolean;
  prompt: string;
}

interface EvalDiagnostic {
  severity: "error" | "warning";
  code: string;
  message: string;
  ids: string[];
}

interface ClaudeUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}

interface ClaudeJsonOutput {
  result?: string;
  usage?: ClaudeUsage;
  total_cost_usd?: number;
  duration_ms?: number;
  is_error?: boolean;
}

interface RoundRecord {
  round: number;
  rawOutput: string;
  source: string;
  steps: string[][];
  ok: boolean;
  diagnostics: EvalDiagnostic[];
  unresolvedStepIds: string[];
  outputTokens: number;
  inputTokens: number;
  costUsd: number;
  durationMs: number;
}

interface CaseResult {
  model: string;
  brief: string;
  run: number;
  ok: boolean;
  rounds: number;
  roundsToZero: number | null;
  sourceChars: number;
  sourceTokens: number;
  totalOutputTokens: number;
  totalInputTokens: number;
  totalCostUsd: number;
  finalErrors: number;
  finalWarnings: number;
  unresolvedStepIds: string[];
  pngPath?: string;
  defects?: Defects;
  /** With `--rerender`, the earlier run's picture of the same source. */
  beforePngPath?: string;
}

/** Picture defects found from the drawn geometry alone. */
interface Defects {
  crossings: number;
  edgeThroughShape: number;
  labelOverlap: number;
}

/** What the shared checker reads: drawn shapes, edges as polylines, and label boxes. */
interface Geometry {
  shapes: Box[];
  edges: Array<{ id: string; points: Array<{ x: number; y: number }> }>;
  labels: Box[];
}

interface Box {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

type Side = "before" | "after";

/** A blind pairwise verdict on the earlier and the new picture of one saved source. */
interface Verdict {
  model: string;
  brief: string;
  run: number;
  winner: Side | "tie";
  scores: Record<Side, number>;
  defects: Record<Side, string[]>;
  reason: string;
}

const BRIEFS: readonly Brief[] = [
  {
    id: "components",
    title: "Components with enclosure and gutter routing",
    steps: true,
    prompt:
      "Draw a backend architecture diagram. Outside the backend boundary on the left are two actors/clients: Web App and Admin Portal. Inside a titled enclosure called 'Backend' are two rows: top row has API Gateway (accent), Orders Service, and Billing Service; bottom row has Auth Service, Event Bus (queue), and Postgres (database). Connect: Web App -> API Gateway ('HTTPS'), Admin Portal -> API Gateway ('HTTPS'), API Gateway -> Auth Service ('verify'), API Gateway -> Orders Service ('create order'), Orders Service -> Billing Service ('charge'), Orders Service -> Event Bus ('order.created'), Billing Service -> Postgres ('save invoice'), and a cross-cutting edge from API Gateway directly to Postgres ('read config') that must route cleanly around intermediate shapes without crossing them. Also write 4 `<Step focus=\"...\">` steps walking through: (1) clients entering the gateway, (2) auth check, (3) order creation and billing, (4) direct config read and persistence.",
  },
  {
    id: "state-machine",
    title: "Order payment state machine",
    steps: false,
    prompt:
      "Draw a state machine for an order payment lifecycle with five states arranged cleanly: Draft, Pending, Paid (accent), Shipped, and Refunded (warning). Transitions: Draft -> Pending ('submit'), Pending -> Paid ('capture'), Paid -> Pending ('re-authorize') as an opposite return transition that does not overlap capture, Pending -> Pending ('retry') as a self-loop, Paid -> Shipped ('dispatch'), Paid -> Refunded ('refund'), and Shipped -> Refunded ('return', dashed). Keep all state boxes the same size.",
  },
  {
    id: "flow-decision",
    title: "Webhook processing flow with decision",
    steps: true,
    prompt:
      "Draw a webhook processing flowchart from a start dot to an end dot. Main vertical flow: start ('POST /hook') -> 'Verify HMAC' (box) -> 'Valid?' (decision) -> 'Enqueue Job' (box, label 'yes') -> 'Return 202' (box) -> end. On the 'no' branch to the right of the decision: 'Log Rejected' (box, warning) -> 'Return 401' (box) -> end. Also write 4 `<Step focus=\"...\">` steps: (1) webhook arrives and signature is verified, (2) decision check, (3) valid webhook is enqueued and returns 202, (4) invalid webhook is logged and returns 401.",
  },
  {
    id: "sequence",
    title: "Batch worker sequence with alt and loop",
    steps: true,
    prompt:
      "Draw a sequence diagram with 4 participants: Client (actor), API (box), Queue (queue), and Worker (box). Flow: Client calls API ('POST /jobs'), API sends async to Queue ('enqueue'), API replies to Client ('202 Accepted'). Then a 'loop' fragment titled 'until empty': Worker calls Queue ('poll'), Queue replies to Worker ('job'). Inside the loop, an 'alt' fragment with two branches: 'valid' where Worker self-calls ('process') and adds a note over Worker ('Marks job done'), and 'invalid' where Worker sends async to Queue ('dead-letter'). Number the messages. Also write 3 `<Step focus=\"...\">` steps: (1) client submits job and gets 202, (2) worker polls in the loop, (3) alt branch handling valid vs invalid jobs.",
  },
  {
    id: "timeline",
    title: "Lock contention timeline",
    steps: true,
    prompt:
      "Draw a concurrency timeline in ms with 4 lanes: Worker 1, Worker 2, Worker 3, and mutex (with lock icon). Spans: Worker 1 runs 'critical section' 0-3 then 'write response' 3-6; Worker 2 runs 'parse' 0-1, 'wait mutex' (waiting) 1-3, 'critical section' 3-5; Worker 3 runs 'wait mutex' (waiting) 2-5, 'critical section' 5-7; mutex shows 'held by W1' 0-3, 'held by W2' 3-5, 'held by W3' 5-7. Add unlock/wake flows from Worker 1 at 3 to Worker 2 at 3 ('unlock'), and from Worker 2 at 5 to Worker 3 at 5 ('unlock'). Also write 3 `<Step focus=\"...\">` steps: (1) Worker 2 blocks while Worker 1 holds the mutex, (2) Worker 1 unlocks and wakes Worker 2, (3) Worker 3 waits behind both.",
  },
  {
    id: "fk-tables",
    title: "Foreign-key database tables",
    steps: false,
    prompt:
      "Draw three monospace database tables side by side (top-aligned) with column header 'column | type | key': (1) 'organizations' with rows 'id | uuid | PK' and 'name | text'; (2) 'users' with rows 'id | uuid | PK', 'org_id | uuid | FK' (accent), and 'email | text'; (3) 'memberships' (category 'New') with rows 'user_id | uuid | FK', 'org_id | uuid | FK', and 'role | text'. Draw foreign-key arrows from users.org_id -> organizations.id, memberships.user_id -> users.id, and memberships.org_id -> organizations.id without overlapping the tables.",
  },
  {
    id: "tcp-header",
    title: "32-bit TCP packet header",
    steps: false,
    prompt:
      "Draw a 32-bit-wide TCP header bit-field diagram titled 'TCP header' with top bit ruler every 8 bits (0, 8, 16, 24) and left byte-offset ruler stepping by 4 (0, 4, 8, ...). Fields in order: Source port (16), Destination port (16), Sequence number (32), Acknowledgment number (32), Off (4), Rsv (4), Flags (8, pinned with badge 1 and category 'Changed'), Window (16), Checksum (16), Urgent pointer (16), Options (32). Below the header, place two notes side by side: '1  CWR and ECE signal congestion' and 'Up to 40 bytes', with an arrow from the second note to the Options field.",
  },
  {
    id: "decision-tree",
    title: "5xx incident triage decision tree",
    steps: false,
    prompt:
      "Draw a top-down decision tree for 5xx error triage. Root is a decision 'Status 5xx?'. Branch 'yes' goes to decision 'Upstream up?'; its 'yes' branch goes to box 'Check proxy', and its 'no' branch goes to decision 'OOM killed?', whose 'yes' branch goes to box 'Raise memory' (warning) and 'no' branch goes to box 'Restart pod' (warning). The root's 'no' branch (dashed) goes to box 'Check client'.",
  },
];

const { values: opts } = parseArgs({
  options: {
    models: { type: "string", default: "sonnet" },
    only: { type: "string" },
    "max-feedback-rounds": { type: "string", default: "3" },
    runs: { type: "string", default: "1" },
    effort: { type: "string", default: "low" },
    concurrency: { type: "string", default: "1" },
    "dry-run": { type: "boolean", default: false },
    judge: { type: "string", default: "sonnet" },
    rerender: { type: "string" },
  },
});

/** Saved sources to recompile, from `--rerender`: one entry per model, brief and run. */
const saved = (opts.rerender ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean)
  .flatMap((dir) =>
    readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .flatMap((m) =>
        readdirSync(path.join(dir, m.name)).flatMap((file) => {
          const hit = /^(.+?)(?:-r(\d+))?\.json$/.exec(file);
          if (!hit || file.includes(".transcript.")) return [];
          const base = path.join(dir, m.name, file.slice(0, -".json".length));
          return [
            {
              model: m.name,
              brief: hit[1] as string,
              run: Number(hit[2] ?? 1),
              file: `${base}.json`,
              // Runs from the JS-versus-JSON eval named the picture `<tag>-json.png`.
              before: [`${base}.png`, `${base}-json.png`].find((f) => existsSync(f)),
            },
          ];
        }),
      ),
  );

const models = opts.rerender
  ? [...new Set(saved.map((s) => s.model))]
  : opts.models
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
const onlySet = opts.only
  ? new Set(
      opts.only
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    )
  : undefined;
const maxFeedbackRounds = Number(opts["max-feedback-rounds"]);
if (!Number.isInteger(maxFeedbackRounds) || maxFeedbackRounds < 0 || maxFeedbackRounds > 10) {
  throw new Error("--max-feedback-rounds must be an integer between 0 and 10");
}
const runs = Number(opts.runs);
if (!Number.isInteger(runs) || runs < 1 || runs > 10) {
  throw new Error("--runs must be an integer between 1 and 10");
}
const concurrency = Number(opts.concurrency);
if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16) {
  throw new Error("--concurrency must be an integer between 1 and 16");
}
const selectedBriefs = onlySet ? BRIEFS.filter((b) => onlySet.has(b.id)) : [...BRIEFS];
if (!selectedBriefs.length) {
  throw new Error(
    `No briefs matched --only=${opts.only}. Available: ${BRIEFS.map((b) => b.id).join(", ")}`,
  );
}

const root = process.cwd();
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outDir = path.join(root, ".cache", "diagram-eval", `run-${stamp}`);
const workDir = path.join(os.tmpdir(), `botdepot-diagram-eval-${process.pid}`);

/** Strip YAML frontmatter from a guide markdown file. */
function readGuide(relPath: string): string {
  const raw = readFileSync(path.join(root, relPath), "utf8");
  return raw.replace(/^---\n[\s\S]*?\n---\n+/, "").trim();
}

function buildInitialPrompt(brief: Brief): string {
  const guide = readGuide("src/server/guides/diagram.md");
  const formatInstr =
    "Output the diagram as a single ```json fenced code block containing only the JSON object.";
  const stepInstr = brief.steps
    ? '\nAfter the diagram code block, output a ```mdx fenced code block containing the `<Step focus="...">...</Step>` tags.'
    : "";
  return [
    "You are authoring a diagram following the guide below. Follow the guide strictly and aim for zero diagnostics on the first try.",
    "",
    "<guide>",
    guide,
    "</guide>",
    "",
    "<brief>",
    brief.prompt,
    "</brief>",
    "",
    `${formatInstr}${stepInstr}`,
    "Do not include any extra commentary outside the code block(s).",
  ].join("\n");
}

function buildFeedbackPrompt(
  brief: Brief,
  prevSource: string,
  prevSteps: string[][],
  diagnostics: EvalDiagnostic[],
): string {
  const diagLines = diagnostics.map((d) => `- [${d.severity}] ${d.code}: ${d.message}`);
  const prevStepBlock =
    brief.steps && prevSteps.length
      ? `\nPrevious steps:\n\`\`\`mdx\n${prevSteps.map((ids, i) => `<Step focus="${ids.join(" ")}">Step ${i + 1}</Step>`).join("\n")}\n\`\`\`\n`
      : "";
  return [
    buildInitialPrompt(brief),
    "",
    "<previous_attempt>",
    "```json",
    prevSource,
    "```",
    prevStepBlock,
    "Compiler diagnostics to fix:",
    ...diagLines,
    "</previous_attempt>",
    "",
    "Fix every diagnostic above and output the complete updated diagram (and updated `<Step>` block if requested).",
  ].join("\n");
}

/** Extract the diagram source from a fenced code block, falling back to raw text. */
function extractSource(reply: string): string {
  const match = /```(?:json)?\s*\n([\s\S]*?)```/i.exec(reply);
  if (match?.[1]) return match[1].trim();
  return reply.trim();
}

/** Extract each `<Step focus="...">` focus list from the agent reply. */
function extractSteps(reply: string): string[][] {
  const steps: string[][] = [];
  const re = /<Step\b[^>]*\bfocus="([^"]*)"/g;
  for (const match of reply.matchAll(re)) {
    const ids = (match[1] ?? "").trim().split(/\s+/).filter(Boolean);
    steps.push(ids);
  }
  return steps;
}

interface AgyJsonOutput {
  status?: string;
  response?: string;
  duration_seconds?: number;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    thinking_tokens?: number;
    cache_read_tokens?: number;
  };
}

interface ModelReply {
  text: string;
  outputTokens: number;
  inputTokens: number;
  costUsd: number;
  durationMs: number;
}

/** Run `agy --output-format json` in `workDir` for `agy:*` or `gemini-*` models. */
async function runAgy(model: string, prompt: string): Promise<ModelReply> {
  const agyModel = model.startsWith("agy:") ? model.slice(4) : model;
  return new Promise((resolve, reject) => {
    const child = spawn(
      "agy",
      ["--output-format", "json", "--model", agyModel, "--disable-slash-commands", "-p", prompt],
      { cwd: workDir, stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`agy exited ${code}: ${stderr.trim() || stdout.trim()}`));
        return;
      }
      let parsed: AgyJsonOutput;
      try {
        parsed = JSON.parse(stdout) as AgyJsonOutput;
      } catch (err) {
        reject(
          new Error(
            `Failed to parse agy JSON output: ${err instanceof Error ? err.message : String(err)}\n${stdout.slice(0, 400)}`,
          ),
        );
        return;
      }
      if (parsed.status && parsed.status !== "SUCCESS") {
        reject(new Error(`agy returned status ${parsed.status}: ${parsed.response ?? "unknown"}`));
        return;
      }
      const usage = parsed.usage ?? {};
      resolve({
        text: parsed.response ?? "",
        outputTokens: usage.output_tokens ?? 0,
        inputTokens: (usage.input_tokens ?? 0) + (usage.cache_read_tokens ?? 0),
        costUsd: 0,
        durationMs: Math.round((parsed.duration_seconds ?? 0) * 1000),
      });
    });
  });
}

/** Dispatch to `agy` for `agy:*` / `gemini-*` models, else `claude`. */
function runModel(model: string, prompt: string): Promise<ModelReply> {
  if (model.startsWith("agy:") || model.startsWith("gemini-")) return runAgy(model, prompt);
  return runClaude(model, prompt);
}

/** Run `claude -p --output-format json` in `workDir` with the prompt on stdin. */
async function runClaude(model: string, prompt: string): Promise<ModelReply> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "claude",
      [
        "-p",
        "--output-format",
        "json",
        "--model",
        model,
        "--effort",
        opts.effort,
        "--tools",
        "",
        "--strict-mcp-config",
        "--system-prompt",
        "You author diagrams strictly following the provided guide. Output only the requested fenced code block(s).",
        "--no-session-persistence",
        "--max-turns",
        "1",
      ],
      { cwd: workDir, stdio: ["pipe", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`claude exited ${code}: ${stderr.trim() || stdout.trim()}`));
        return;
      }
      let parsed: ClaudeJsonOutput;
      try {
        parsed = JSON.parse(stdout) as ClaudeJsonOutput;
      } catch (err) {
        reject(
          new Error(
            `Failed to parse claude JSON output: ${err instanceof Error ? err.message : String(err)}\n${stdout.slice(0, 400)}`,
          ),
        );
        return;
      }
      if (parsed.is_error) {
        reject(new Error(`claude returned error: ${parsed.result ?? "unknown"}`));
        return;
      }
      const usage = parsed.usage ?? {};
      resolve({
        text: parsed.result ?? "",
        outputTokens: usage.output_tokens ?? 0,
        inputTokens:
          (usage.input_tokens ?? 0) +
          (usage.cache_creation_input_tokens ?? 0) +
          (usage.cache_read_input_tokens ?? 0),
        costUsd: parsed.total_cost_usd ?? 0,
        durationMs: parsed.duration_ms ?? 0,
      });
    });
    child.stdin.write(prompt);
    child.stdin.end();
  });
}

/** Compile a JSON source and return diagnostics, focusable ids, and PNG bytes when it compiles. */
async function compileSource(source: string): Promise<{
  ok: boolean;
  diagnostics: EvalDiagnostic[];
  knownIds: Set<string>;
  renderPng: () => Promise<Uint8Array>;
  svg?: string;
  geometry?: Geometry;
}> {
  const { result: res, file } = await compileNextPicture(source, "light", "png");
  return {
    ok: res.ok,
    diagnostics: res.diagnostics,
    knownIds: new Set([...res.ids, ...Object.keys(res.groups)]),
    svg: res.svg || undefined,
    ...(res.scene && {
      geometry: {
        shapes: res.scene.shapes.filter((s) => !s.passive).map((s) => ({ id: s.id, ...s.rect })),
        edges: res.scene.wires.map((w) => ({
          id: w.id,
          points: w.curve ? sampleCurve(w.points) : w.points,
        })),
        labels: res.scene.wires.flatMap((w) => (w.label ? [{ id: w.id, ...w.label.rect }] : [])),
      },
    }),
    renderPng: async () => {
      if (!file) throw new Error("Cannot render PNG for a failed diagram");
      return file.data;
    },
  };
}

/** Check `<Step focus>` ids against `knownIds`, returning unresolved ids and diagnostics. */
function checkStepIds(
  brief: Brief,
  steps: string[][],
  knownIds: Set<string>,
): { unresolved: string[]; diagnostics: EvalDiagnostic[] } {
  if (!brief.steps) return { unresolved: [], diagnostics: [] };
  if (steps.length === 0) {
    return {
      unresolved: [],
      diagnostics: [
        {
          severity: "error",
          code: "MISSING_STEPS",
          message: 'Brief requested `<Step focus="...">` tags, but none were found.',
          ids: [],
        },
      ],
    };
  }
  const unresolved: string[] = [];
  const diagnostics: EvalDiagnostic[] = [];
  const sample = [...knownIds].slice(0, 30).join(", ");
  steps.forEach((focusIds, i) => {
    for (const id of focusIds) {
      if (!knownIds.has(id)) {
        unresolved.push(id);
        diagnostics.push({
          severity: "error",
          code: "UNKNOWN_STEP_ID",
          message: `Step ${i + 1} focuses "${id}", which is not a known id in this diagram. Known ids: ${sample}.`,
          ids: [id],
        });
      }
    }
  });
  return { unresolved, diagnostics };
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

async function runCase(model: string, brief: Brief, run: number): Promise<CaseResult> {
  const caseDir = path.join(outDir, model.replace(/[^a-zA-Z0-9._-]/g, "_"));
  mkdirSync(caseDir, { recursive: true });
  const tag = runs > 1 ? `${brief.id}-r${run}` : brief.id;

  const rounds: RoundRecord[] = [];
  let totalOutputTokens = 0;
  let totalInputTokens = 0;
  let totalCostUsd = 0;
  let roundsToZero: number | null = null;
  let lastSource = "";
  let lastSteps: string[][] = [];
  let lastDiagnostics: EvalDiagnostic[] = [];
  let lastUnresolved: string[] = [];
  let lastOk = false;
  let lastRenderPng: (() => Promise<Uint8Array>) | undefined;
  let lastSvg: string | undefined;
  let lastGeometry: Geometry | undefined;

  const maxAttempts = 1 + maxFeedbackRounds;
  for (let round = 1; round <= maxAttempts; round++) {
    const prompt =
      round === 1
        ? buildInitialPrompt(brief)
        : buildFeedbackPrompt(brief, lastSource, lastSteps, lastDiagnostics);
    const reply = await runModel(model, prompt);
    totalOutputTokens += reply.outputTokens;
    totalInputTokens += reply.inputTokens;
    totalCostUsd += reply.costUsd;

    const source = extractSource(reply.text);
    const steps = extractSteps(reply.text);
    const compiled = await compileSource(source);
    const stepCheck = compiled.ok
      ? checkStepIds(brief, steps, compiled.knownIds)
      : { unresolved: [], diagnostics: [] };
    const diagnostics = [...compiled.diagnostics, ...stepCheck.diagnostics];

    rounds.push({
      round,
      rawOutput: reply.text,
      source,
      steps,
      ok: compiled.ok,
      diagnostics,
      unresolvedStepIds: stepCheck.unresolved,
      outputTokens: reply.outputTokens,
      inputTokens: reply.inputTokens,
      costUsd: reply.costUsd,
      durationMs: reply.durationMs,
    });

    lastSource = source;
    lastSteps = steps;
    lastDiagnostics = diagnostics;
    lastUnresolved = stepCheck.unresolved;
    lastOk = compiled.ok;
    if (compiled.ok) {
      lastRenderPng = compiled.renderPng;
      lastSvg = compiled.svg;
      lastGeometry = compiled.geometry;
    }

    if (compiled.ok && diagnostics.length === 0) {
      roundsToZero = round;
      break;
    }
  }

  writeFileSync(path.join(caseDir, `${tag}.json`), lastSource);
  writeFileSync(
    path.join(caseDir, `${tag}.transcript.json`),
    JSON.stringify({ model, brief: brief.id, run, rounds }, null, 2),
  );

  let pngPath: string | undefined;
  if (lastRenderPng) {
    try {
      const png = await lastRenderPng();
      pngPath = path.join(caseDir, `${tag}.png`);
      writeFileSync(pngPath, png);
    } catch (err) {
      console.error(
        `  [${model}/${tag}] PNG render failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  if (lastSvg) {
    writeFileSync(path.join(caseDir, `${tag}.svg`), lastSvg);
  }

  const finalErrors = lastDiagnostics.filter((d) => d.severity === "error").length;
  const finalWarnings = lastDiagnostics.filter((d) => d.severity === "warning").length;

  return {
    model,
    brief: brief.id,
    run,
    ok: lastOk,
    rounds: rounds.length,
    roundsToZero,
    sourceChars: lastSource.length,
    sourceTokens: estimateTokens(lastSource),
    totalOutputTokens,
    totalInputTokens,
    totalCostUsd,
    finalErrors,
    finalWarnings,
    unresolvedStepIds: lastUnresolved,
    pngPath,
    ...(lastGeometry && { defects: countDefects(lastGeometry) }),
  };
}

/** Recompile one saved source with the current compiler; token and round fields stay zero. */
async function rerenderCase(job: (typeof saved)[number], brief: Brief): Promise<CaseResult> {
  const caseDir = path.join(outDir, job.model);
  mkdirSync(caseDir, { recursive: true });
  const source = readFileSync(job.file, "utf8");
  const compiled = await compileSource(source);
  const tag = `${job.brief}-r${job.run}`;
  writeFileSync(path.join(caseDir, `${tag}.json`), source);
  let pngPath: string | undefined;
  if (compiled.ok) {
    pngPath = path.join(caseDir, `${tag}.png`);
    writeFileSync(pngPath, await compiled.renderPng());
  }
  if (compiled.svg) writeFileSync(path.join(caseDir, `${tag}.svg`), compiled.svg);
  return {
    model: job.model,
    brief: brief.id,
    run: job.run,
    ok: compiled.ok,
    rounds: 0,
    roundsToZero: null,
    sourceChars: source.length,
    sourceTokens: estimateTokens(source),
    totalOutputTokens: 0,
    totalInputTokens: 0,
    totalCostUsd: 0,
    finalErrors: compiled.diagnostics.filter((d) => d.severity === "error").length,
    finalWarnings: compiled.diagnostics.filter((d) => d.severity === "warning").length,
    unresolvedStepIds: [],
    pngPath,
    beforePngPath: job.before,
    ...(compiled.geometry && { defects: countDefects(compiled.geometry) }),
  };
}

/** A quadratic curve's start, control, and end as a 12-leg polyline. */
function sampleCurve(p: Array<{ x: number; y: number }>): Array<{ x: number; y: number }> {
  const [a, c, b] = p as [
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
  ];
  return Array.from({ length: 13 }, (_, i) => {
    const t = i / 12;
    const u = 1 - t;
    return {
      x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
      y: u * u * a.y + 2 * u * t * c.y + t * t * b.y,
    };
  });
}

type Pt = { x: number; y: number };
const legs = (pts: Pt[]) => pts.slice(1).map((q, i) => [pts[i] as Pt, q] as const);

/** Whether p→q and r→s cross away from their ends. */
function crosses(p: Pt, q: Pt, r: Pt, s: Pt): boolean {
  const d = (q.x - p.x) * (s.y - r.y) - (q.y - p.y) * (s.x - r.x);
  if (Math.abs(d) < 1e-9) return false;
  const t = ((r.x - p.x) * (s.y - r.y) - (r.y - p.y) * (s.x - r.x)) / d;
  const u = ((r.x - p.x) * (q.y - p.y) - (r.y - p.y) * (q.x - p.x)) / d;
  return t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98;
}

const inside = (b: Box, p: Pt, pad = 0) =>
  p.x >= b.x - pad && p.x <= b.x + b.w + pad && p.y >= b.y - pad && p.y <= b.y + b.h + pad;

/** Whether p→q passes through the interior of b (inset 3 units). */
function through(p: Pt, q: Pt, b: Box): boolean {
  const r = { id: "", x: b.x + 3, y: b.y + 3, w: b.w - 6, h: b.h - 6 };
  if (r.w <= 0 || r.h <= 0) return false;
  for (let i = 1; i < 20; i++) {
    const t = i / 20;
    if (inside(r, { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t })) return true;
  }
  return false;
}

const boxesOverlap = (a: Box, b: Box) =>
  a.x + 2 < b.x + b.w && b.x + 2 < a.x + a.w && a.y + 2 < b.y + b.h && b.y + 2 < a.y + a.h;

/**
 * Count crossings between edges that share no end, edges through shapes other than those at
 * their ends (and the records holding them), and labels over shapes or other labels.
 */
function countDefects(g: Geometry): Defects {
  let crossings = 0;
  let edgeThroughShape = 0;
  let labelOverlap = 0;
  const near = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y) < 4;
  for (let i = 0; i < g.edges.length; i++)
    for (let j = i + 1; j < g.edges.length; j++) {
      const a = g.edges[i]?.points ?? [];
      const b = g.edges[j]?.points ?? [];
      const ends = [a[0], a[a.length - 1]];
      if (ends.some((e) => e && (near(e, b[0] as Pt) || near(e, b[b.length - 1] as Pt)))) continue;
      if (legs(a).some(([p, q]) => legs(b).some(([r, s]) => crosses(p, q, r, s)))) crossings++;
    }
  for (const e of g.edges) {
    const first = e.points[0];
    const last = e.points[e.points.length - 1];
    if (!first || !last) continue;
    const hit = g.shapes.some(
      (s) =>
        !inside(s, first, 2) &&
        !inside(s, last, 2) &&
        legs(e.points).some(([p, q]) => through(p, q, s)),
    );
    if (hit) edgeThroughShape++;
  }
  g.labels.forEach((l, i) => {
    if (
      g.shapes.some((s) => boxesOverlap(l, s)) ||
      g.labels.some((m, j) => j > i && boxesOverlap(l, m))
    )
      labelOverlap++;
  });
  return { crossings, edgeThroughShape, labelOverlap };
}

/**
 * Show a judge model the brief and the earlier and new pictures of one source as A and B in
 * random order, without saying which is which, and ask for a winner, scores, and defects.
 */
async function judgePair(r: CaseResult, brief: Brief): Promise<Verdict> {
  const dir = path.join(os.tmpdir(), `botdepot-diagram-judge-${process.pid}-${brief.id}`);
  mkdirSync(dir, { recursive: true });
  const pics: Array<[Side, string]> = [
    ["before", r.beforePngPath as string],
    ["after", r.pngPath as string],
  ];
  const [a, b] = Math.random() < 0.5 ? [pics[1], pics[0]] : pics;
  writeFileSync(path.join(dir, "A.png"), readFileSync(a[1]));
  writeFileSync(path.join(dir, "B.png"), readFileSync(b[1]));
  const prompt = `Two diagrams were drawn for the same brief. Read ${path.join(dir, "A.png")} and ${path.join(dir, "B.png")}.

Brief:
${brief.prompt}

Judge each picture as a reader would: does it show what the brief asks, is it easy to follow, and does it have defects such as edges crossing each other or running through shapes, overlapping or clipped labels, cramped or lopsided layout, or missing elements. Ignore small differences in colors and fonts.

Answer with only this JSON: {"winner": "A" | "B" | "tie", "scoreA": 1-10, "scoreB": 1-10, "defectsA": ["..."], "defectsB": ["..."], "reason": "one sentence"}`;
  try {
    const text = await new Promise<string>((resolve, reject) => {
      const child = spawn(
        "claude",
        [
          "-p",
          "--output-format",
          "json",
          "--model",
          opts.judge,
          "--tools",
          "Read",
          "--allowedTools",
          "Read",
          "--add-dir",
          dir,
          "--strict-mcp-config",
          "--no-session-persistence",
          "--max-turns",
          "5",
        ],
        { cwd: dir, stdio: ["pipe", "pipe", "pipe"] },
      );
      let out = "";
      let err = "";
      child.stdout.on("data", (c: Buffer) => {
        out += c.toString("utf8");
      });
      child.stderr.on("data", (c: Buffer) => {
        err += c.toString("utf8");
      });
      child.on("error", reject);
      child.on("close", (code) => {
        if (code !== 0)
          return reject(new Error(`judge exited ${code}: ${err.trim() || out.trim()}`));
        try {
          resolve((JSON.parse(out) as ClaudeJsonOutput).result ?? "");
        } catch (e) {
          reject(e);
        }
      });
      child.stdin.write(prompt);
      child.stdin.end();
    });
    const json = JSON.parse(/\{[\s\S]*\}/.exec(text)?.[0] ?? "{}") as {
      winner?: string;
      scoreA?: number;
      scoreB?: number;
      defectsA?: string[];
      defectsB?: string[];
      reason?: string;
    };
    const of = (letter: string | undefined): Side | "tie" =>
      letter === "A" ? a[0] : letter === "B" ? b[0] : "tie";
    return {
      model: r.model,
      brief: brief.id,
      run: r.run,
      winner: of(json.winner),
      scores: { [a[0]]: json.scoreA ?? 0, [b[0]]: json.scoreB ?? 0 } as Record<Side, number>,
      defects: { [a[0]]: json.defectsA ?? [], [b[0]]: json.defectsB ?? [] } as Record<
        Side,
        string[]
      >,
      reason: json.reason ?? "",
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Picture quality: defect counts per model, then the judge's verdicts when there are any. */
function formatVerdictsMarkdown(results: CaseResult[], verdicts: Verdict[]): string {
  const lines = [
    "",
    "## Picture quality",
    "",
    "| Model | Crossings | Edge through shape | Label overlap |",
    "|---|---:|---:|---:|",
  ];
  for (const model of models) {
    const rs = results.filter((r) => r.model === model);
    const sum = (k: keyof Defects) => rs.reduce((n, r) => n + (r.defects?.[k] ?? 0), 0);
    lines.push(
      `| ${model} | ${sum("crossings")} | ${sum("edgeThroughShape")} | ${sum("labelOverlap")} |`,
    );
  }
  if (verdicts.length) {
    const count = (w: Side | "tie") => verdicts.filter((v) => v.winner === w).length;
    lines.push(
      "",
      `Judge: after wins ${count("after")}, before wins ${count("before")}, ties ${count("tie")}.`,
      "",
      "| Model | Brief | Run | Winner | Before | After | Reason |",
      "|---|---|---:|---|---:|---:|---|",
    );
    for (const v of verdicts)
      lines.push(
        `| ${v.model} | ${v.brief} | ${v.run} | ${v.winner} | ${v.scores.before} | ${v.scores.after} | ${v.reason.replace(/\|/g, "/")} |`,
      );
  }
  return `${lines.join("\n")}\n`;
}

/** One section per saved source with the earlier and the new picture side by side. */
function formatCompareMdx(results: CaseResult[]): string {
  const out = ["# Earlier and new pictures", ""];
  const picture = (file: string | undefined, alt: string) =>
    file ? `![${alt}](${path.relative(outDir, file)})` : "No picture.";
  for (const r of results) {
    const d = r.defects;
    const note = d
      ? `crossings ${d.crossings}, through shapes ${d.edgeThroughShape}, label overlaps ${d.labelOverlap}, warnings ${r.finalWarnings}`
      : "Failed to compile.";
    out.push(
      `## ${r.model} / ${r.brief} / r${r.run}`,
      "",
      "<Columns>",
      `<Panel label="Before">\n\n${picture(r.beforePngPath, `${r.brief} before`)}\n\n</Panel>`,
      `<Panel label="After">\n\n${picture(r.pngPath, `${r.brief} after`)}\n\n${note}\n\n</Panel>`,
      "</Columns>",
      "",
    );
  }
  return out.join("\n");
}

function formatSummaryMarkdown(results: CaseResult[]): string {
  const lines = [
    "# Diagram Eval",
    "",
    "| Model | Brief | Run | Ok | Rounds (to 0) | Src tok | Out tok | Err | Warn | Unresolved steps | Cost |",
    "|---|---|---:|---|---:|---:|---:|---:|---:|---:|---:|",
  ];
  for (const r of results) {
    const rtz = r.roundsToZero === null ? `${r.rounds} (-)` : `${r.roundsToZero}`;
    lines.push(
      `| ${r.model} | ${r.brief} | ${r.run} | ${r.ok ? "yes" : "no"} | ${rtz} | ${r.sourceTokens} | ${r.totalOutputTokens} | ${r.finalErrors} | ${r.finalWarnings} | ${r.unresolvedStepIds.length} | $${r.totalCostUsd.toFixed(4)} |`,
    );
  }
  lines.push("", "## Totals by model", "");
  lines.push(
    "| Model | Zero-diag | Avg rounds | Sum src tok | Sum out tok | Sum err | Sum warn | Unresolved steps | Cost |",
  );
  lines.push("|---|---:|---:|---:|---:|---:|---:|---:|---:|");
  for (const model of models) {
    const group = results.filter((r) => r.model === model);
    if (!group.length) continue;
    const zero = group.filter((r) => r.roundsToZero !== null).length;
    const avgRounds = (group.reduce((s, r) => s + r.rounds, 0) / group.length).toFixed(2);
    const srcTok = group.reduce((s, r) => s + r.sourceTokens, 0);
    const outTok = group.reduce((s, r) => s + r.totalOutputTokens, 0);
    const err = group.reduce((s, r) => s + r.finalErrors, 0);
    const warn = group.reduce((s, r) => s + r.finalWarnings, 0);
    const unres = group.reduce((s, r) => s + r.unresolvedStepIds.length, 0);
    const cost = group.reduce((s, r) => s + r.totalCostUsd, 0);
    lines.push(
      `| ${model} | ${zero}/${group.length} | ${avgRounds} | ${srcTok} | ${outTok} | ${err} | ${warn} | ${unres} | $${cost.toFixed(4)} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}

if (opts["dry-run"]) {
  for (const brief of selectedBriefs) {
    const prompt = buildInitialPrompt(brief);
    console.log(
      `${brief.id.padEnd(15)} steps=${String(brief.steps).padEnd(5)} prompt=${prompt.length} chars (~${estimateTokens(prompt)} tok)`,
    );
  }
  process.exit(0);
}

mkdirSync(outDir, { recursive: true });
mkdirSync(workDir, { recursive: true });
console.log(`Output: ${outDir}`);
console.log(`Workdir: ${workDir}`);

const jobs: Array<{ model: string; brief: Brief; run: number }> = [];
for (const model of models)
  for (let run = 1; run <= runs; run++)
    for (const brief of selectedBriefs) jobs.push({ model, brief, run });

const results: CaseResult[] = opts.rerender ? [] : new Array(jobs.length);
let nextJob = 0;
if (opts.rerender) {
  for (const job of saved) {
    const brief = BRIEFS.find((b) => b.id === job.brief);
    if (!brief || (onlySet && !onlySet.has(brief.id))) continue;
    const res = await rerenderCase(job, brief);
    results.push(res);
    console.log(
      `${job.model} / ${job.brief} (r${job.run}): ok=${res.ok} err=${res.finalErrors} warn=${res.finalWarnings} defects=${JSON.stringify(res.defects ?? {})}`,
    );
  }
} else {
  try {
    const workers = Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
      for (;;) {
        const i = nextJob++;
        const job = jobs[i];
        if (!job) return;
        const res = await runCase(job.model, job.brief, job.run);
        results[i] = res;
        console.log(
          `[${i + 1}/${jobs.length}] ${job.model} / ${job.brief.id} (r${job.run}): ok=${res.ok} rounds=${res.rounds} err=${res.finalErrors} warn=${res.finalWarnings} unres=${res.unresolvedStepIds.length} src~${res.sourceTokens}tok out=${res.totalOutputTokens}tok`,
        );
      }
    });
    await Promise.all(workers);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

const verdicts: Verdict[] = [];
if (opts.rerender && opts.judge !== "none")
  for (const r of results) {
    const brief = BRIEFS.find((b) => b.id === r.brief);
    if (!brief || !r.pngPath || !r.beforePngPath) continue;
    try {
      const v = await judgePair(r, brief);
      verdicts.push(v);
      console.log(
        `[judge] ${r.model} / ${r.brief} (r${r.run}): ${v.winner} (before ${v.scores.before}, after ${v.scores.after}) ${v.reason}`,
      );
    } catch (err) {
      console.error(
        `[judge] ${r.model} / ${r.brief} failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
writeFileSync(path.join(outDir, "verdicts.json"), JSON.stringify(verdicts, null, 2));

const markdown =
  (opts.rerender ? "" : formatSummaryMarkdown(results)) + formatVerdictsMarkdown(results, verdicts);
writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(results, null, 2));
if (opts.rerender) writeFileSync(path.join(outDir, "compare.mdx"), formatCompareMdx(results));
writeFileSync(path.join(outDir, "summary.md"), markdown);
console.log(`\n${markdown}`);
