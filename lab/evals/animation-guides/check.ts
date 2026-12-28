/** What the animation eval measures of one figure without a judge. */
import ts from "typescript";
import type { Playable } from "../../../src/figure/recording.ts";
import type { ArtifactDiagnostic } from "../../../src/protocol/ws-ui.ts";
import { API } from "../../../src/server/documents/animation-script.ts";
import { compileFigure } from "../../../src/server/documents/artifacts.ts";
import type { FigureSource } from "../../../src/server/documents/figure-source.ts";
import { stepTextTree } from "../../../src/server/documents/markdown.ts";
import type { Brief } from "../shared/figures.ts";
import { figureOf, written } from "./prompt.ts";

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
export interface Attempt {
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
  /** Of the `calls` in the frontmatter of the case, those that are not there; `a|b` is either. */
  missing: string[];
}

export interface Checked {
  /** Of the attempt, where the fix rounds look for them. */
  diagnostics: ArtifactDiagnostic[];
  attempt: Attempt;
  source: FigureSource;
  playable?: Playable;
}

/** Records the figure in an answer, looks at each of its pictures, and counts what is wrong. */
export async function check(answer: string, brief: Brief): Promise<Checked> {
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
    diagnostics,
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
      missing: (brief.fields.get("calls") ?? "")
        .split(" ")
        .filter(Boolean)
        .filter((either) => !either.split("|").some((name) => calls.has(name))),
    },
  };
}
