/** Artifact references and the compiler for source kinds: a diagram is a JSON document. */
import { loadData, type ReadData } from "../diagram-next/data.ts";
import { compileSvgDiagram } from "../diagram-next/svg-diagram.ts";
import type {
  ArtifactDiagnostic,
  ArtifactEntry,
  ArtifactKind,
  MarkdownNode,
  SourceArtifactKind,
} from "../protocol/ws-ui.ts";
import { fontMeasure } from "./font-measure.ts";
import { lucideIcons } from "./lucide-icons.ts";

export interface CompileArtifactResult {
  ok: boolean;
  compiled?: unknown;
  diagnostics: ArtifactDiagnostic[];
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
 * Compile source text of a source kind, with charts reading their data through `readData`;
 * never rejects, since a failure comes back as diagnostics.
 */
export function compileArtifact(
  kind: SourceArtifactKind,
  source: string,
  renderText: RenderStepText,
  readData?: ReadData,
): Promise<CompileArtifactResult> {
  switch (kind) {
    case "diagram":
      return compileDiagram(source, renderText, readData);
  }
}

/**
 * Compile a JSON diagram source for the web app, with the server's fonts and icons, each step's
 * text rendered by `renderText`, and chart data read by `readData` (none without it).
 */
export async function compileDiagram(
  source: string,
  renderText: RenderStepText,
  readData?: ReadData,
): Promise<CompileArtifactResult> {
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
