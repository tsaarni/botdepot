/** Artifact references and the compiler for figures: diagrams, which are JSON documents, and animations. */
import { loadData, type ReadData } from "../../diagram-next/data.ts";
import { compileSvgDiagram, type SvgDiagram } from "../../diagram-next/svg-diagram.ts";
import type { Playable } from "../../figure/recording.ts";
import type {
  ArtifactDiagnostic,
  ArtifactEntry,
  ArtifactKind,
  FigureAnimation,
  MarkdownNode,
} from "../../protocol/ws-ui.ts";
import { colorCode } from "./animation-code.ts";
import { recordAnimation, type ScriptBudget, scriptBudget } from "./animation-recording.ts";
import { animationIcons, checkAnimationScript } from "./animation-script.ts";
import { type StartingDiagram, webStage } from "./animation-stage.ts";
import type { FigureContent } from "./figure-source.ts";
import { fontMeasure } from "./font-measure.ts";
import { highlightCodeLines } from "./highlight.ts";
import { lucideIcons } from "./lucide-icons.ts";

export interface CompileDiagramResult {
  ok: boolean;
  compiled?: unknown;
  diagnostics: ArtifactDiagnostic[];
}

/** A compiled figure: a diagram, or with `animation` one that moves, whose diagram is optional. */
export interface CompileFigureResult extends CompileDiagramResult {
  animation?: FigureAnimation;
}

/** What a compile takes besides the source. */
export interface CompileContext {
  /** Reads the data of charts; without it, they have none. */
  readData?: ReadData;
  /** The time that the scripts of a document share; without it, the figure has its own. */
  budget?: ScriptBudget;
}

/** Turns a diagram step's Markdown text into the tree the browser renders. */
export type RenderStepText = (text: string) => Promise<MarkdownNode>;

export interface SubmitArtifactResult {
  ok: boolean;
  /** The artifact's kind after this submit; absent when a file could not be read. */
  kind?: ArtifactKind;
  rev: number;
  diagnostics: ArtifactDiagnostic[];
  /** The Markdown that shows the artifact in a reply. */
  reference?: string;
}

/**
 * The Markdown that shows an artifact in a reply: `<Diagram>` for a diagram, a link named after
 * the file for a PDF, HTML page, or other file, else an image with empty alt text. The agent adds
 * the caption to the reference; without one, nothing shows below the artifact.
 */
export function artifactReference(entry: Pick<ArtifactEntry, "kind" | "id" | "file">): string {
  if (entry.kind === "diagram") return `<Diagram id="${entry.id}" />`;
  if (entry.kind === "pdf" || entry.kind === "html" || entry.kind === "file") {
    const label = (entry.file?.name ?? entry.id).replace(/[[\]\r\n]/g, " ");
    return `[${label}](artifact:${entry.id})`;
  }
  return `![](artifact:${entry.id})`;
}

/**
 * Compile a JSON diagram source for the web app, with the server's fonts and icons, each step's
 * text rendered by `renderText`, and chart data read by `readData` (none without it). A source that
 * does not compile comes back as diagnostics.
 */
export async function compileDiagram(
  source: string,
  renderText: RenderStepText,
  readData?: ReadData,
): Promise<CompileDiagramResult> {
  const { ok, compiled, diagnostics, start } = await drawDiagram(source, renderText, readData);
  if (Object.keys(start?.scene.hidden ?? {}).length)
    diagnostics.push({
      severity: "warning",
      code: "hidden",
      message:
        "`hidden` only works in an animation, whose script shows the messages, so all of them show. Remove it, or use `build` with `steps`.",
    });
  return { ok, ...(compiled ? { compiled } : {}), diagnostics };
}

/** `compileDiagram`, with what an animation starts from. */
async function drawDiagram(
  source: string,
  renderText: RenderStepText,
  readData?: ReadData,
): Promise<CompileDiagramResult & { compiled?: SvgDiagram; start?: StartingDiagram }> {
  const { result, diagram } = compileSvgDiagram(source, {
    measure: fontMeasure().measure,
    icons: lucideIcons(),
    ...(readData && { data: await loadData(source, readData) }),
  });
  if (diagram)
    diagram.steps = await Promise.all(
      diagram.steps.map(async (step) => ({ ...step, tree: await renderText(step.text) })),
    );
  return {
    ok: Boolean(diagram),
    ...(diagram ? { compiled: diagram } : {}),
    ...(diagram && result.scene ? { start: { ...result, scene: result.scene } } : {}),
    diagnostics: result.diagnostics.map(({ severity, code, message }) => ({
      severity,
      code,
      message,
    })),
  };
}

/**
 * Compile a figure's code blocks: `json` is its diagram, as for `compileDiagram`, and `js` makes it
 * an animation. The script runs here, in a sandbox (`animation-recording.ts`), and the browser plays
 * what it recorded. An animation with any error does not compile.
 */
export async function compileFigure(
  { source, diagnostics: problems }: FigureContent,
  renderText: RenderStepText,
  { readData, budget = scriptBudget() }: CompileContext = {},
): Promise<CompileFigureResult> {
  if (problems.length) return { ok: false, diagnostics: problems };
  const { json, js: script } = source;
  if (script === undefined) return compileDiagram(json ?? "", renderText, readData);
  const drawn = json === undefined ? undefined : await drawDiagram(json, renderText, readData);
  const drawing = drawn?.compiled;
  const { icons, diagnostics: unknownIcons } = animationIcons(script);
  const diagnostics = [
    ...(drawn?.diagnostics ?? []),
    ...checkAnimationScript(script),
    ...unknownIcons,
  ];
  if (drawing?.steps.length) {
    diagnostics.push({
      severity: "error",
      code: "ANIMATION_STEPS",
      message:
        "The JSON has `steps`, but the script has the steps of an animation. Remove `steps` from the JSON.",
    });
  }
  if (diagnostics.some((d) => d.severity === "error")) return { ok: false, diagnostics };
  const start = drawn?.start;
  const recorded = await recordAnimation(script, Object.keys(icons), start, budget);
  diagnostics.push(...recorded.diagnostics);
  const { recording } = recorded;
  if (!recording) return { ok: false, diagnostics };
  const { colors, unknown } = await colorCode(recording, highlightCodeLines);
  for (const lang of unknown)
    diagnostics.push({
      severity: "warning",
      code: "ANIMATION_CODE",
      message: `code() has no colors for the language "${lang.slice(0, 40)}". Name one such as "ts", "python", or "sh", or leave out \`lang\`.`,
    });
  const texts = Object.entries(recording.steps).map(
    async ([key, { text }]) => [key, await renderText(text)] as const,
  );
  const playable: Playable = {
    recording,
    stage: webStage(recording, start, (name) => icons[name], colors),
    texts: Object.fromEntries(await Promise.all(texts)),
  };
  return {
    ok: true,
    ...(drawing ? { compiled: drawing } : {}),
    animation: { script, playable },
    diagnostics,
  };
}
