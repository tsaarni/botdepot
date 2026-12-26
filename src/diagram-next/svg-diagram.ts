/**
 * `SvgDiagram`: a JSON diagram as the web app shows it. The SVG paints with `--diagram-<color>`
 * custom properties that the page sets from its theme, so one copy serves light and dark.
 */
import { type CompileResult, compileNext } from "./compile.ts";
import { unesc } from "./render.ts";
import type { DiagramStep } from "./steps.ts";
import { lightColors, lightPaint, type Paint } from "./style.ts";
import type { ChartHover, Lookups, Scene } from "./types.ts";

export interface SvgDiagram {
  format: "svg";
  svg: string;
  width: number;
  height: number;
  /** Group id to the ids it holds, so a step can focus a group. */
  groups: Record<string, string[]>;
  /** Edge id to the two elements it joins, so focusing both ends focuses the edge. */
  ends: Record<string, [string, string]>;
  /** The elements of each legend entry, by its `data-legend` index in the SVG: categories, then chart series. */
  legend: string[][];
  /** Elements shown only in the steps that focus them. */
  stepOnly: string[];
  /** Element id to its text, for prompt references; absent for elements without text. */
  labels: Record<string, string>;
  /** The walkthrough, in order; empty for a figure without steps. */
  steps: ShownStep[];
  /** Each element is hidden until the first step that focuses it. */
  build: boolean;
  /** Hover data of each chart in the figure. */
  charts: ChartHover[];
}

/** A step as the web app shows it. */
export interface ShownStep extends DiagramStep {
  /** The text as a Markdown tree (`MarkdownNode` in the protocol), which the server adds. */
  tree?: unknown;
}

/** The custom property that holds theme color `token`, such as `--diagram-accent`. */
export const colorProperty = (token: string) => `--diagram-${token}`;

/** Every theme color a diagram paints with. */
export const colorTokens = Object.keys(lightColors);

/** Paints with the page's theme. */
export const themePaint: Paint = {
  ...lightPaint,
  colors: Object.fromEntries(colorTokens.map((t) => [t, `var(${colorProperty(t)})`])),
};

/** True when `compiled` came from `compileSvgDiagram`, not from the draw-function compiler. */
export function isSvgDiagram(compiled: unknown): compiled is SvgDiagram {
  return (compiled as SvgDiagram | undefined)?.format === "svg";
}

/** The ids of the elements that `svg`, a drawn diagram, has. */
export function svgIds(svg: string): string[] {
  return [...svg.matchAll(/ data-id="([^"]*)"/g)].map(([, id = ""]) => unesc(id));
}

/**
 * The elements each category's legend entry highlights: those in the category, and what its
 * enclosures hold, edges between their contents included. An element without a category belongs to
 * the innermost enclosure that has one.
 */
function legendElements(scene: Scene, categories: string[]): string[][] {
  const categoryOf = new Map<string, string>();
  for (const e of [...scene.shapes, ...scene.wires, ...scene.frames, ...scene.decos])
    if (e.id && e.category) categoryOf.set(e.id, e.category);
  const enclosures = scene.frames
    .flatMap((f) =>
      f.category ? [{ category: f.category, held: new Set(scene.groups[f.id]) }] : [],
    )
    // An enclosure holds more than any inside it, so the innermost claims its contents first.
    .sort((a, b) => a.held.size - b.held.size);
  for (const { category, held } of enclosures) {
    const edges = scene.wires.filter((w) => w.ends?.every((end) => held.has(end)));
    for (const id of [...held, ...edges.map((w) => w.id)])
      if (!categoryOf.has(id)) categoryOf.set(id, category);
  }
  return categories.map((category) =>
    [...categoryOf].flatMap(([id, c]) => (c === category ? [id] : [])),
  );
}

/** Compile a JSON source for the web app; `diagram` is absent when it has errors. */
export function compileSvgDiagram(
  source: string,
  lookups: Lookups,
): { result: CompileResult; diagram?: SvgDiagram } {
  const result = compileNext(source, lookups, { paint: themePaint });
  const { scene } = result;
  if (!result.ok || !scene) return { result };
  const labels: Record<string, string> = {};
  const label = (id: string | undefined, text: string | undefined) => {
    if (id && text && !labels[id]) labels[id] = text;
  };
  for (const s of scene.shapes) label(s.id, s.lines.map((l) => l.text).join(" "));
  for (const w of scene.wires) label(w.id, w.label?.text);
  for (const f of scene.frames) label(f.id, f.title ?? f.tab);
  for (const d of scene.decos) label(d.id, d.label);
  const stepOnly = [...scene.shapes, ...scene.wires, ...scene.frames, ...scene.decos]
    .filter((e) => e.stepOnly && e.id)
    .map((e) => e.id as string);
  return {
    result,
    diagram: {
      format: "svg",
      svg: result.svg,
      width: result.width,
      height: result.height,
      groups: result.groups,
      ends: result.ends,
      legend: [
        ...legendElements(scene, result.categories),
        ...scene.decos.flatMap((d) => (d.legend ? [d.legend.elements] : [])),
      ],
      stepOnly,
      labels,
      steps: result.walkthrough.steps,
      build: result.walkthrough.build,
      charts: scene.charts,
    },
  };
}
