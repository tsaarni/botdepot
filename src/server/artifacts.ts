/** Server-side artifact compiler using vendored `yapparatus` diagram engine (`vm`, `fontkit`, Lucide). */
import type { DiagramBuilder } from "../diagram/builder.ts";
import type { CompiledDiagram } from "../diagram/drawing.ts";
import { compileFigure, drawFailed, type FigureStep } from "../diagram/figure.ts";
import { diagnosticCodes } from "../document/diagnostic.ts";
import type { ArtifactDiagnostic } from "../protocol/ws-ui.ts";
import { authorFunction, timedOut } from "./author-function.ts";
import { fontMeasure } from "./font-measure.ts";
import { lucideIcons } from "./lucide-icons.ts";

export interface CompileArtifactResult {
  ok: boolean;
  compiled?: unknown;
  diagnostics: ArtifactDiagnostic[];
}

export interface CompileDiagramOptions {
  steps?: FigureStep[];
  build?: boolean;
}

const drawFile = "botdepot:draw";

export function artifactKey(kind: string, id: string): string {
  return `${kind}:${id}`;
}

export function artifactReferenceTag(kind: string, id: string): string {
  if (kind === "diagram") {
    return `<Diagram id="${id}" />`;
  }
  return `<Artifact kind="${kind}" id="${id}" />`;
}

export function compileArtifact(
  kind: string,
  source: string,
  options?: CompileDiagramOptions,
): CompileArtifactResult {
  if (kind === "diagram") {
    return compileYapparatusDiagram(source, options?.steps ?? [], options?.build ?? false);
  }
  return {
    ok: false,
    diagnostics: [
      {
        severity: "error",
        code: "UNSUPPORTED_KIND",
        message: `Unsupported artifact kind "${kind}". Supported kinds: diagram.`,
      },
    ],
  };
}

function compileYapparatusDiagram(
  source: string,
  steps: FigureStep[],
  build: boolean,
): CompileArtifactResult {
  const trimmed = source.trim();
  if (!trimmed) {
    return {
      ok: false,
      diagnostics: [
        {
          severity: "error",
          code: "EMPTY_SOURCE",
          message:
            'Diagram source is empty. Provide a draw function `(d) => { ... }`. Call `get_guide({ topic: "diagram" })` for the builder API.',
        },
      ],
    };
  }

  if (/^<svg[\s>]/i.test(trimmed)) {
    return {
      ok: false,
      diagnostics: [
        {
          severity: "error",
          code: "DRAW_FAILED",
          message:
            'Diagram source must be a JavaScript draw function `(d) => { ... }`, not raw SVG. Call `get_guide({ topic: "diagram" })` for the builder API.',
        },
      ],
    };
  }

  let draw: ReturnType<typeof authorFunction>;
  try {
    draw = authorFunction(trimmed, drawFile);
  } catch (error) {
    return toResult(drawFailed(explain(error)));
  }

  if (!draw) {
    return toResult(drawFailed("Diagram source must evaluate to a function: `(d) => { ... }`."));
  }

  const { measure, uncovered } = fontMeasure();
  const drawing = compileFigure(
    {
      draw: (d: DiagramBuilder) => {
        try {
          draw(d);
        } catch (error) {
          throw new Error(explain(error));
        }
      },
      steps,
      build,
    },
    { measure, icons: lucideIcons() },
  );

  if (uncovered.size > 0) {
    const characters = [...uncovered];
    drawing.diagnostics.push({
      code: "FONT_FALLBACK",
      message: `The text has ${characters.map((c) => `"${c}"`).join(", ")}, which the web app's fonts do not have. Use characters the fonts have, such as "->" for "→".`,
      ids: [],
      subject: characters.join(""),
    });
  }

  return toResult(drawing);
}

function toResult(drawing: CompiledDiagram): CompileArtifactResult {
  const diagnostics: ArtifactDiagnostic[] = drawing.diagnostics.map((d) => ({
    severity: diagnosticCodes[d.code].severity,
    code: d.code,
    message: d.message,
  }));
  return {
    ok: drawing.ok,
    ...(drawing.ok ? { compiled: drawing } : {}),
    diagnostics,
  };
}

function asError(error: unknown): { name: string; message: string } | undefined {
  return typeof error === "object" && error !== null && "message" in error
    ? (error as Error)
    : undefined;
}

function explain(thrown: unknown): string {
  const error = asError(thrown);
  if (!error) return String(thrown);
  if (timedOut(error)) return "draw did not finish in 1 second. Check its loops.";
  const name = error.name === "ReferenceError" && /^(\S+) is not defined$/.exec(error.message)?.[1];
  if (name) {
    return `draw uses ${name}, which it does not define. A draw program uses only its parameter \`d\` and values defined inside draw.`;
  }
  return error.message;
}
