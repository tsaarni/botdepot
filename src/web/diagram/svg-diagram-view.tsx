/**
 * The SVG of a compiled JSON diagram, in a shadow root so its classes, ids, and `<style>` stay
 * apart from the page. Each element's step state is a `data-state` attribute on its `data-id` group.
 */
import * as stylex from "@stylexjs/stylex";
import { type KeyboardEvent, type MouseEvent, useLayoutEffect, useRef } from "react";
import type { ElementState } from "../../diagram-next/step-view.ts";
import type { SvgDiagram } from "../../diagram-next/svg-diagram.ts";
import { focus } from "../style/focus.ts";
import { theme } from "../style/theme.stylex.ts";

/** Least scale before the figure scrolls sideways, so its text stays readable. */
const minScale = 0.75;

/** How each step state looks; the class `step` marks a step-only element. */
const stateCss = [
  ":host{display:block}",
  "svg{display:block;max-width:100%;height:auto;margin-inline:auto}",
  "[data-id]{transition:opacity 150ms}",
  "[data-state=dim]{opacity:0.3}",
  "[data-state=hidden],[data-state=absent]{visibility:hidden}",
  ".pick [data-id]{cursor:pointer}",
  // The element the reader jumped to takes the accent tint that a quoted text range gets. It
  // overrides every role and state look while it lasts, hence `!important`.
  // A record's rim is drawn over its rows, so it keeps no fill.
  "[data-id].arrived:not(.rim) .body{fill:color-mix(in srgb,var(--diagram-accent) 22%,var(--diagram-surfaceRaised))!important}",
  "[data-id].arrived .body{stroke:var(--diagram-accent)!important}",
  "[data-id].arrived :is(.line,.open,.edge,.divider){stroke:var(--diagram-accent)!important}",
  "[data-id].arrived .head{fill:var(--diagram-accent)!important}",
].join("");

/** How long a jump's highlight stays, in ms. */
const ARRIVE_MS = 1800;
const arriveTimers = new WeakMap<SVGElement, number>();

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

/** Briefly tint an element the reader arrived at, as a quoted text range is tinted. */
export function flashDiagramElement(el: SVGElement) {
  window.clearTimeout(arriveTimers.get(el));
  el.classList.add("arrived");
  arriveTimers.set(
    el,
    window.setTimeout(() => el.classList.remove("arrived"), ARRIVE_MS),
  );
}

export function SvgDiagramView({
  diagram,
  title,
  marker,
  stale,
  interactive,
  stateOf,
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
  onClick?: (event: MouseEvent) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
}) {
  const host = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const root = el.shadowRoot ?? el.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${stateCss}</style>${diagram.svg}`;
  }, [diagram.svg]);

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
    <div
      ref={host}
      data-figure={marker}
      role="img"
      aria-label={title}
      tabIndex={onKeyDown ? 0 : undefined}
      onClick={onClick}
      onKeyDown={onKeyDown}
      {...stylex.props(
        styles.host,
        styles.minWidth(Math.round(diagram.width * minScale)),
        stale && styles.stale,
        onKeyDown && focus.ring,
      )}
    />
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
