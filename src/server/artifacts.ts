/** Artifact references and the compiler for figures: diagrams, which are JSON documents, and animations. */
import { loadData, type ReadData } from "../diagram-next/data.ts";
import { compileSvgDiagram, type SvgDiagram } from "../diagram-next/svg-diagram.ts";
import type {
  AnimationScene,
  ArtifactDiagnostic,
  ArtifactEntry,
  ArtifactKind,
  MarkdownNode,
} from "../protocol/ws-ui.ts";
import { animationIcons, checkAnimationScript } from "./animation-script.ts";
import type { FigureContent } from "./figure-source.ts";
import { fontMeasure } from "./font-measure.ts";
import { lucideIcons } from "./lucide-icons.ts";

export interface CompileDiagramResult {
  ok: boolean;
  compiled?: unknown;
  diagnostics: ArtifactDiagnostic[];
}

/** A compiled figure: a diagram, or with `scene` an animation, whose diagram is optional. */
export interface CompileFigureResult extends CompileDiagramResult {
  scene?: AnimationScene;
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
    diagnostics: result.diagnostics.map(({ severity, code, message }) => ({
      severity,
      code,
      message,
    })),
  };
}

/**
 * An animation's stage, in units: its least width, its height without a diagram, the room it leaves
 * above and below one, and its least height.
 */
const STAGE = { width: 640, height: 320, room: 36, minHeight: 80 };

/**
 * Compile a figure's code blocks: `json` is its diagram, as for `compileDiagram`, and `js` makes it
 * an animation. The script is only parsed for errors here; it runs in the browser, in a sandboxed
 * frame. An animation with any error does not compile.
 */
export async function compileFigure(
  { source, diagnostics: problems }: FigureContent,
  renderText: RenderStepText,
  readData?: ReadData,
): Promise<CompileFigureResult> {
  if (problems.length) return { ok: false, diagnostics: problems };
  const { json, js: script } = source;
  if (script === undefined) return compileDiagram(json ?? "", renderText, readData);
  const drawn = json === undefined ? undefined : await compileDiagram(json, renderText, readData);
  const drawing = drawn?.compiled as SvgDiagram | undefined;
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
  const scene: AnimationScene = {
    script,
    icons,
    width: Math.ceil(Math.max(STAGE.width, drawing?.width ?? 0)),
    height: Math.ceil(drawing ? drawing.height + 2 * STAGE.room : STAGE.height),
    minHeight: Math.ceil(Math.max(STAGE.minHeight, drawing?.height ?? 0)),
  };
  return { ok: true, ...(drawing ? { compiled: drawing } : {}), scene, diagnostics };
}
