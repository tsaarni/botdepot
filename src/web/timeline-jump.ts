/** Shared in-session jump-and-flash helpers for prompt references and `#anchor` links. */
import * as stylex from "@stylexjs/stylex";
import { parseAnchorTarget } from "./anchors.ts";
import { flashElement } from "./diagram/element.tsx";
import { radius, theme } from "./style/theme.stylex.ts";

/** Briefly highlight an HTML element using StyleX theme tokens (never clipped by `contain: paint`). */
export function flashHtmlElement(el: HTMLElement): void {
  const card = el.tagName === "FIGURE" ? el.querySelector<HTMLElement>(".figure-card") : null;
  const target = card ?? el;
  const style = card ? styles.arrivedCard : styles.arrived;
  const classes = stylex.props(style).className?.split(" ").filter(Boolean) ?? [];
  if (classes.length === 0) return;
  target.classList.add(...classes);
  window.setTimeout(() => target.classList.remove(...classes), 1800);
}

/** Scroll `scroller` vertically so `box` is centered, without calling `scrollIntoView`. */
export function scrollContainerToBox(
  scroller: HTMLElement,
  box: DOMRect,
  behavior: ScrollBehavior,
): void {
  const view = scroller.getBoundingClientRect();
  const delta = box.top + box.height / 2 - (view.top + view.height / 2);
  scroller.scrollBy({ top: delta, behavior });
}

/** Scroll a wide `.figure-scroll` horizontally if `el` is outside its viewport. */
export function scrollFigureHorizontally(el: Element, smooth: boolean): void {
  const figScroller = el.closest<HTMLElement>(".figure-scroll");
  if (!figScroller || figScroller.scrollWidth <= figScroller.clientWidth) return;
  const view = figScroller.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  if (box.left >= view.left && box.right <= view.right) return;
  figScroller.scrollBy({
    left: (box.left + box.right) / 2 - (view.left + view.right) / 2,
    behavior: smooth ? "smooth" : "auto",
  });
}

/** Pick the most recent candidate before `origin` in document order, else the first after it. */
function pickNearestTarget(candidates: Element[], origin: Element): Element | null {
  if (candidates.length === 0) return null;
  let lastBefore: Element | null = null;
  let firstAfter: Element | null = null;
  for (const el of candidates) {
    if (el === origin) continue;
    const rel = origin.compareDocumentPosition(el);
    if (rel & Node.DOCUMENT_POSITION_PRECEDING) {
      lastBefore = el;
    } else if (!firstAfter) {
      firstAfter = el;
    }
  }
  return lastBefore ?? firstAfter ?? candidates[0] ?? null;
}

/** Jump from a clicked `#anchor` link to a heading, diagram, or diagram element in the same view. */
export function jumpToAnchor(linkEl: HTMLElement, rawHash: string): boolean {
  const parsed = parseAnchorTarget(rawHash);
  if (!parsed) return false;
  const scroller =
    linkEl.closest<HTMLElement>(".timeline-scroller") ??
    linkEl.closest<HTMLElement>("[role=complementary]");
  if (!scroller) return false;

  const findTarget = (): Element | null => {
    if (parsed.diagramElement) {
      const { figure, element } = parsed.diagramElement;
      const scoped = [
        ...scroller.querySelectorAll(
          `[data-anchor="${CSS.escape(figure)}"] [data-element-id="${CSS.escape(element)}"]`,
        ),
      ];
      if (scoped.length > 0) return pickNearestTarget(scoped, linkEl);
    }
    const exact = [...scroller.querySelectorAll(`[data-anchor="${CSS.escape(parsed.target)}"]`)];
    if (exact.length > 0) return pickNearestTarget(exact, linkEl);

    if (parsed.collapsed !== parsed.target) {
      const relaxed = [
        ...scroller.querySelectorAll(`[data-anchor="${CSS.escape(parsed.collapsed)}"]`),
      ];
      if (relaxed.length > 0) return pickNearestTarget(relaxed, linkEl);
    }
    const byId = [...scroller.querySelectorAll(`[id="${CSS.escape(parsed.target)}"]`)];
    return pickNearestTarget(byId, linkEl);
  };

  const target = findTarget();
  if (!target) return false;

  const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  scrollContainerToBox(scroller, target.getBoundingClientRect(), smooth ? "smooth" : "auto");

  requestAnimationFrame(() => {
    const settled = findTarget();
    if (!settled) return;
    const view = scroller.getBoundingClientRect();
    const box = settled.getBoundingClientRect();
    if (box.bottom < view.top || box.top > view.bottom) {
      scrollContainerToBox(scroller, box, "auto");
    }
    if (settled instanceof SVGElement) {
      scrollFigureHorizontally(settled, smooth);
      flashElement(settled);
    } else if (settled instanceof HTMLElement) {
      flashHtmlElement(settled);
    }
  });
  return true;
}

const styles = stylex.create({
  arrived: {
    backgroundColor: `color-mix(in srgb, ${theme.accent} 22%, transparent)`,
    borderRadius: radius.sm,
  },
  arrivedCard: {
    borderColor: theme.accentStrong,
    boxShadow: `inset 0 0 0 1px ${theme.accentStrong}`,
  },
});
