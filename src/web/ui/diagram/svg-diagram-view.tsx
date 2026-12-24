/**
 * The SVG of a compiled JSON diagram, in a shadow root so its classes, ids, and `<style>` stay
 * apart from the page. Each element's step state is a `data-state` attribute on its `data-id` group.
 */
import * as stylex from "@stylexjs/stylex";
import { type KeyboardEvent, type MouseEvent, useContext, useLayoutEffect, useRef } from "react";
import type { ElementState } from "../../../diagram-next/step-view.ts";
import type { SvgDiagram } from "../../../diagram-next/svg-diagram.ts";
import { StaticPageContext } from "../../base/static-page.ts";
import { focus } from "../../base/style/focus.ts";
import { theme } from "../../base/style/theme.stylex.ts";
import { attachChartHover, chartHoverCss } from "./chart-hover.ts";
import { attachLegendHover, legendHoverCss } from "./legend-hover.ts";

/** Least scale before the figure scrolls sideways, so its text stays readable. */
const minScale = 0.75;

/** How each step state looks; the class `step` marks a step-only element. */
const stateCss = [
  ":host{display:block}",
  "svg{display:block;max-width:100%;height:auto;margin-inline:auto}",
  // Fade between steps as the old renderer did; print shows every step-built element.
  "[data-id]{transition:opacity 200ms}",
  "[data-state=dim]{opacity:0.35}",
  "[data-state=hidden],[data-state=absent]{opacity:0;pointer-events:none}",
  "@media print{[data-state=dim],[data-state=hidden]{opacity:1}}",
  "@media (prefers-reduced-motion:reduce){[data-id],.scrim path{transition:none}}",
  // A focused element is drawn heavier, by the stroke boost on top of its usual width.
  "[data-id][data-state=focus] :is(.body,.line,.open,.detail,.edge){stroke-width:2.25px}",
  "[data-id][data-state=focus].accent :is(.body,.line,.open,.edge){stroke-width:2.75px}",
  ".pick [data-id]{cursor:pointer}",
  // Charts: a focused range shows its scrim, which fades the plot outside the range. While only
  // ranges and other marks are focused, the series stay, since the range is about them.
  // Two focused ranges would each fade the other, so then neither scrim shows.
  ".scrim path{transition:opacity 200ms}",
  "svg:not(:has(.strip[data-state=focus]~.strip[data-state=focus])) [data-state=focus].scrim path{opacity:0.72}",
  "svg:has(.range[data-state=focus]):not(:has(:is(.series,.fill,.bars)[data-state=focus])) :is(.series,.fill,.bars)[data-state=dim]{opacity:1}",
  "[data-id][data-state=focus].series path{stroke-width:2.75px}",
  chartHoverCss,
  legendHoverCss,
].join("");

/** The element under a pointer or key event: its `data-id` group, found through the shadow root. */
export function eventElement(event: { nativeEvent: Event }): SVGElement | undefined {
  return event.nativeEvent
    .composedPath()
    .find((t): t is SVGElement => t instanceof SVGElement && t.dataset.id !== undefined);
}

/**
 * Each element `id` in the diagrams under `scope` that match `figures`, a selector of their
 * `<figure>` or of an ancestor; `figures` empty matches every diagram.
 */
export function diagramElements(scope: ParentNode, figures: string, id: string): SVGElement[] {
  return [...scope.querySelectorAll(`${figures} [data-figure]`)].flatMap((host) => {
    const el = host.shadowRoot?.querySelector<SVGElement>(`[data-id="${CSS.escape(id)}"]`);
    return el ? [el] : [];
  });
}

/** What the shadow root of a diagram holds. */
const shadowHtml = (svg: string) => `<style>${stateCss}</style>${svg}`;

/** An attribute's value as the diagram's renderer escaped it, plain again. */
const unescapeAttribute = (value: string) =>
  value
    .replaceAll("&quot;", '"')
    .replaceAll("&gt;", ">")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&");

/** `svg` with each element's state written in, for a page without the script that sets it. */
function svgWithStates(svg: string, stateOf: (element: string) => ElementState): string {
  return svg.replace(/ data-id="([^"]*)"/g, (attribute, id: string) => {
    const state = stateOf(unescapeAttribute(id));
    return state ? `${attribute} data-state="${state}"` : attribute;
  });
}

export function SvgDiagramView({
  diagram,
  title,
  marker,
  stale,
  interactive,
  stateOf,
  onLegend,
  onClick,
  onKeyDown,
}: {
  diagram: SvgDiagram;
  title: string;
  /** Marks the host as `data-figure`, so the figure can find its focused elements. */
  marker: string;
  stale: boolean;
  /** Elements react to clicks: they open steps or offer a quote. */
  interactive: boolean;
  stateOf: (element: string) => ElementState;
  /** Called with the legend entry pointed at or focused, and undefined when it is left. */
  onLegend: (entry: number | undefined) => void;
  onClick?: (event: MouseEvent) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const isStatic = useContext(StaticPageContext);
  const focusable = onKeyDown !== undefined && !isStatic;

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const root = el.shadowRoot ?? el.attachShadow({ mode: "open" });
    root.innerHTML = shadowHtml(diagram.svg);
    const detachChart = attachChartHover(root, diagram.charts);
    const detachLegend = attachLegendHover(root, onLegend);
    return () => {
      detachChart();
      detachLegend();
    };
  }, [diagram.svg, diagram.charts, onLegend]);

  // Runs after every render, since the step, the preview, and the drawing all change states.
  useLayoutEffect(() => {
    const root = host.current?.shadowRoot;
    if (!root) return;
    root.querySelector("svg")?.classList.toggle("pick", interactive);
    for (const el of root.querySelectorAll<SVGElement>("[data-id]")) {
      const state = stateOf(el.dataset.id ?? "");
      if (state) el.dataset.state = state;
      else delete el.dataset.state;
    }
  });

  return (
    // biome-ignore lint/a11y/useSemanticElements: A fieldset groups form fields. An image role would hide the legend entries.
    <div
      ref={host}
      data-figure={marker}
      role="group"
      aria-label={title}
      tabIndex={focusable ? 0 : undefined}
      onClick={onClick}
      onKeyDown={onKeyDown}
      {...stylex.props(
        styles.host,
        styles.minWidth(Math.round(diagram.width * minScale)),
        stale && styles.stale,
        focusable && focus.ring,
      )}
    >
      {isStatic && (
        <template
          shadowrootmode="open"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: The SVG our compiler drew.
          dangerouslySetInnerHTML={{ __html: shadowHtml(svgWithStates(diagram.svg, stateOf)) }}
        />
      )}
    </div>
  );
}

const styles = stylex.create({
  /** The theme colors the SVG's `<style>` reads, so a theme switch needs no new drawing. */
  host: {
    "--diagram-text": theme.text,
    "--diagram-textBody": theme.textBody,
    "--diagram-textMuted": theme.textMuted,
    "--diagram-canvas": theme.canvas,
    "--diagram-surface": theme.surface,
    "--diagram-surfaceRaised": theme.surfaceRaised,
    "--diagram-surfaceHover": theme.surfaceHover,
    "--diagram-diagramShade": theme.diagramShade,
    "--diagram-borderControl": theme.borderControl,
    "--diagram-borderStrong": theme.borderStrong,
    "--diagram-border": theme.border,
    "--diagram-accent": theme.accent,
    "--diagram-accentSurface": theme.accentSurface,
    "--diagram-warning": theme.warning,
    "--diagram-warningSurface": theme.warningSurface,
    "--diagram-category1": theme.category1,
    "--diagram-category1Surface": theme.category1Surface,
    "--diagram-category2": theme.category2,
    "--diagram-category2Surface": theme.category2Surface,
    "--diagram-category3": theme.category3,
    "--diagram-category3Surface": theme.category3Surface,
    "--diagram-category4": theme.category4,
    "--diagram-category4Surface": theme.category4Surface,
  },
  minWidth: (width: number) => ({ minWidth: `${width}px` }),
  stale: { opacity: 0.35, filter: "grayscale(1)" },
});
