/** Artifact references and the compiler for source kinds, which draws diagrams in the QuickJS sandbox. */
import type {
  ArtifactDiagnostic,
  ArtifactEntry,
  ArtifactKind,
  SourceArtifactKind,
} from "../protocol/ws-ui.ts";
import { type CompileArtifactResult, withDiagramSandbox } from "./diagram-sandbox.ts";

export interface SubmitArtifactResult {
  ok: boolean;
  /** The artifact's kind after this submit; absent when a file could not be read. */
  kind?: ArtifactKind;
  rev: number;
  diagnostics: ArtifactDiagnostic[];
  /** The Markdown that shows the artifact in a reply. */
  reference?: string;
}

/** The Markdown that shows an artifact in a reply: `<Diagram>` for walkthrough steps, else a standard image or link. */
export function artifactReference(
  entry: Pick<ArtifactEntry, "kind" | "id" | "caption" | "file">,
): string {
  if (entry.kind === "diagram") return `<Diagram id="${entry.id}" />`;
  const label = (entry.caption ?? entry.file?.name ?? entry.id).replace(/[[\]\r\n]/g, " ");
  if (entry.kind === "pdf" || entry.kind === "html" || entry.kind === "file")
    return `[${label}](artifact:${entry.id})`;
  return `![${label}](artifact:${entry.id})`;
}

/** Compile source text of a source kind; never throws, since a failure comes back as diagnostics. */
export function compileArtifact(
  kind: SourceArtifactKind,
  source: string,
): Promise<CompileArtifactResult> {
  switch (kind) {
    case "diagram":
      return withDiagramSandbox((draw) => draw(source));
  }
}
