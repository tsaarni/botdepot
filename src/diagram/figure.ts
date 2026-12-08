/**
 * A figure: its draw program, its steps, and `build`, compiled and checked together. The page
 * compiler runs it with the web app's fonts and the Lucide icons; tests with fixed lookups.
 */
import type { DiagnosticCode } from "../document/diagnostic.ts";
import { DiagramBuilder } from "./builder.ts";
import { intrusions, nodeOverlap, titleCrossings } from "./compile/checks.ts";
import { compile } from "./compile/compile.ts";
import { type CompiledDiagram, expand, stepFocus } from "./drawing.ts";
import type { Diagnostic } from "./elements.ts";
import { type Rect, union } from "./geometry.ts";
import { defaultMetrics, type Lookups, minScale, readableScale, readingWidth } from "./metrics.ts";
import { Scene } from "./scene.ts";

/** A step as data: its id and the ids it focuses, as written. */
export interface FigureStep {
  id?: string;
  focus: string[];
}

/** What a figure is made of. */
export interface Figure {
  /** Builds the scene: create elements, arrange them, connect them. */
  draw: (d: DiagramBuilder) => void;
  steps: FigureStep[];
  /** Hide each element until the first step that focuses it. */
  build: boolean;
}

/**
 * Runs `draw`, compiles the scene, and checks the steps and the width against `room`, the width
 * the host shows a drawing at full size. Problems are diagnostics and leave `ok` as it was.
 */
export function compileFigure(
  figure: Figure,
  lookups: Lookups,
  room = readingWidth,
): CompiledDiagram {
  const diagram = compileDraw(figure.draw, lookups);
  if (!diagram.ok) return diagram;
  return {
    ...diagram,
    diagnostics: [
      ...diagram.diagnostics,
      ...checkWidth(diagram, room),
      ...checkSteps(figure.steps, diagram, figure.build),
    ],
  };
}

/** A drawing with nothing to show: the draw program could not run. */
export function drawFailed(message: string): CompiledDiagram {
  return {
    ok: false,
    viewBox: { x: 0, y: 0, width: 0, height: 0 },
    nodes: [],
    edges: [],
    enclosures: [],
    frames: [],
    legend: [],
    groups: {},
    icons: {},
    diagnostics: [{ code: "DRAW_FAILED", message, ids: [] }],
  };
}

/** Run the author's draw program on a new scene and compile it, or report why it threw. */
function compileDraw(draw: Figure["draw"], lookups: Lookups): CompiledDiagram {
  const scene = new Scene();
  try {
    draw(new DiagramBuilder(scene));
  } catch (error) {
    return drawFailed(error instanceof Error ? error.message : String(error));
  }
  return compile(scene, lookups);
}

/** Checked against a fixed room, not the current window, so every author sees the same result. */
function checkWidth(diagram: CompiledDiagram, room: number): Diagnostic[] {
  const width = Math.round(diagram.viewBox.width);
  const readable = Math.floor(room / readableScale);
  if (width <= readable) return [];
  const scrolls = Math.floor(room / minScale);
  const scale = Math.max(minScale, room / width);
  const text = defaultMetrics.tabSize;
  const past = pastRoom(diagram, room);
  const named = past.length
    ? ` Past the limit: ${past.slice(0, 6).join(", ")}${past.length > 6 ? ", and more" : ""}.`
    : "";
  return [
    {
      code: "DIAGRAM_TOO_WIDE",
      message: `The drawing is ${width} units wide, so it shows at ${Math.floor(scale * 100)}% and ${text}-unit text shows at ${Math.round(text * scale * 10) / 10} px. Cut ${width - room} units to show it at full size (${room}), or at least ${width - readable} to stay readable (${readable}).${width > scrolls ? ` Past ${scrolls} the figure also scrolls sideways.` : ""}${named} Stack rows into columns or shorten labels.`,
      ids: past,
    },
  ];
}

/**
 * The ids of what reaches past `room` from the drawing's left edge, left to right: top-level
 * shapes, or else the enclosures, frames, and edges that do.
 */
function pastRoom(diagram: CompiledDiagram, room: number): string[] {
  const limit = diagram.viewBox.x + room;
  const past = (items: Array<{ id: string; rect: Rect }>) =>
    items
      .filter((item) => item.rect.x + item.rect.width > limit)
      .sort((a, b) => a.rect.x - b.rect.x)
      .map((item) => item.id);
  const shapes = past(
    diagram.nodes
      .filter((n) => !n.passive && n.parent === undefined)
      .map((n) => ({
        id: n.id,
        rect: union(n.labelRect ? [n.rect, n.labelRect] : [n.rect]) ?? n.rect,
      })),
  );
  if (shapes.length) return shapes;
  const edgeRect = (e: CompiledDiagram["edges"][number]) =>
    union([
      ...e.labels.map((l) => l.rect),
      ...e.points.map((p) => ({ ...p, width: 0, height: 0 })),
    ]);
  return past([
    ...diagram.enclosures.map((e) => ({
      id: e.id,
      rect: e.titleRect ? (union([e.rect, e.titleRect]) ?? e.rect) : e.rect,
    })),
    ...diagram.frames.map((f) => ({ id: f.id, rect: f.rect })),
    ...diagram.edges.flatMap((e) => {
      const rect = edgeRect(e);
      return !e.passive && rect ? [{ id: e.id, rect }] : [];
    }),
  ]);
}

/** Check that steps name known elements, step ids are unique, and stepOnly elements are used. */
function checkSteps(
  figureSteps: FigureStep[],
  diagram: CompiledDiagram,
  build: boolean,
): Diagnostic[] {
  const steps = figureSteps.map((step) => ({ ...step, ...stepFocus(step.focus, diagram) }));
  const elements = [
    ...diagram.nodes.filter((n) => !n.passive).map((n) => n.id),
    ...diagram.edges.filter((e) => !e.passive).map((e) => e.id),
    ...diagram.enclosures.map((e) => e.id),
    ...diagram.frames.map((f) => f.id),
  ];
  const known = new Set([...elements, ...Object.keys(diagram.groups)]);
  const diagnostic = (
    code: DiagnosticCode,
    message: string,
    ids: string[] = [],
    subject?: string,
  ): Diagnostic => ({ code, message, ids, ...(subject ? { subject } : {}) });
  const diagnostics: Diagnostic[] = steps.flatMap((step, i) =>
    step.focus
      .filter((element) => !known.has(element))
      .map((element) =>
        diagnostic(
          "UNKNOWN_ELEMENT",
          `Step ${i + 1} focuses "${element}", which is not an element of this diagram. Elements: ${elements.join(", ")}.`,
          [],
          element,
        ),
      ),
  );
  const ids = new Set<string>();
  for (const step of steps) {
    if (!step.id) continue;
    if (known.has(step.id) || ids.has(step.id))
      diagnostics.push(
        diagnostic(
          "DUPLICATE_ID",
          `Step id "${step.id}" is already used in this figure. Rename the step.`,
          [],
          step.id,
        ),
      );
    ids.add(step.id);
  }
  const stepOnly = diagram.nodes.filter((n) => n.stepOnly);
  const stepOnlyEdges = diagram.edges.filter((e) => e.stepOnly);
  const stepOnlyEnclosures = diagram.enclosures.filter((e) => e.stepOnly);
  const unused = [
    ...stepOnly,
    ...stepOnlyEdges,
    ...stepOnlyEnclosures,
    ...diagram.frames.filter((f) => f.stepOnly),
  ];
  for (const element of unused)
    if (!steps.some((step) => step.elements.has(element.id)))
      diagnostics.push(
        diagnostic(
          "STEP_ONLY_UNUSED",
          `${element.id} is stepOnly, but no step focuses it. Focus it in a step, or remove stepOnly.`,
          [element.id],
        ),
      );
  steps.forEach((step, i) => {
    const together = stepOnly.filter((n) => step.elements.has(n.id));
    for (let a = 0; a < together.length; a++)
      for (let b = a + 1; b < together.length; b++) {
        const [x, y] = [together[a], together[b]];
        const message = x && y && nodeOverlap(x, y);
        if (x && y && message)
          diagnostics.push(
            diagnostic("NODE_OVERLAP", `${message} Step ${i + 1} shows both.`, [x.id, y.id]),
          );
      }
    const shown = <T extends { id: string }>(all: T[]) =>
      all.filter((x) => step.elements.has(x.id));
    const add =
      (code: DiagnosticCode) =>
      ([message, ids]: [string, string[]]) =>
        diagnostics.push(diagnostic(code, `${message} Step ${i + 1} shows both.`, ids));
    for (const e of shown(stepOnlyEnclosures)) {
      titleCrossings(e, shown(stepOnlyEdges)).forEach(add("ENCLOSURE_TITLE_CROSSED"));
      intrusions(e, expand([e.id], diagram.groups), shown(stepOnly)).forEach(
        add("ENCLOSURE_INTRUSION"),
      );
    }
  });
  if (build && !steps.length)
    diagnostics.push(
      diagnostic(
        "BUILD_WITHOUT_STEPS",
        "build reveals elements step by step, but the diagram has no <Step> children. Add steps, or remove build.",
      ),
    );
  if (build && steps.length)
    for (const id of neverFocused(diagram, steps))
      diagnostics.push(
        diagnostic(
          "BUILD_NEVER_FOCUSED",
          `${id} has an edge, but no step focuses it, so build shows it faded from the first step. Focus it in the step where it should appear.`,
          [id],
        ),
      );
  return diagnostics;
}

/**
 * The shapes at an end of an edge that follows its ends that no step focuses. A member counts as
 * its record or text. Shapes without such an edge, enclosures, frames, and grids are scenery.
 */
function neverFocused(diagram: CompiledDiagram, steps: Array<{ elements: Set<string> }>): string[] {
  const parent = new Map(diagram.nodes.map((n) => [n.id, n.parent ?? n.id]));
  const ends = new Set(diagram.edges.flatMap((e) => e.ends ?? []).map((id) => parent.get(id)));
  return diagram.nodes
    .filter((n) => ends.has(n.id) && !n.passive && !n.stepOnly)
    .filter((n) => !steps.some((step) => step.elements.has(n.id)))
    .map((n) => n.id);
}
