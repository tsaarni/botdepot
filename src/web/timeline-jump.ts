/** Jumps within a session's timeline: to `#anchor` targets and to quoted prompt references. */
import * as stylex from "@stylexjs/stylex";
import type { PromptReference } from "../protocol/ws-ui.ts";
import { diagramElements, flashDiagramElement } from "./diagram/svg-diagram-view.tsx";
import { unclipQuote } from "./prompt-references.ts";
import { parseAnchorTarget } from "./prose/anchors.ts";
import { radius, theme } from "./style/theme.stylex.ts";

/** Briefly highlight an HTML element using StyleX theme tokens (never clipped by `contain: paint`). */
function flashHtmlElement(el: HTMLElement): void {
  const card = el.tagName === "FIGURE" ? el.querySelector<HTMLElement>(".figure-card") : null;
  const target = card ?? el;
  const style = card ? styles.arrivedCard : styles.arrived;
  const classes = stylex.props(style).className?.split(" ").filter(Boolean) ?? [];
  if (classes.length === 0) return;
  target.classList.add(...classes);
  window.setTimeout(() => target.classList.remove(...classes), 1800);
}

/** Scroll `scroller` vertically so `box` is centered, without calling `scrollIntoView`. */
function scrollContainerToBox(scroller: HTMLElement, box: DOMRect): void {
  const view = scroller.getBoundingClientRect();
  const delta = box.top + box.height / 2 - (view.top + view.height / 2);
  scroller.scrollBy({ top: delta });
}

/** Scroll a wide `.figure-scroll` horizontally if `el`, in a diagram's shadow root, is outside its viewport. */
function scrollFigureHorizontally(el: Element): void {
  const root = el.getRootNode();
  const host = root instanceof ShadowRoot ? root.host : el;
  const figScroller = host.closest<HTMLElement>(".figure-scroll");
  if (!figScroller || figScroller.scrollWidth <= figScroller.clientWidth) return;
  const view = figScroller.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  if (box.left >= view.left && box.right <= view.right) return;
  figScroller.scrollBy({ left: (box.left + box.right) / 2 - (view.left + view.right) / 2 });
}

/** Scroll `el` into view in `scroller` when it is outside it, then flash it. */
function revealAndFlash(scroller: HTMLElement, el: Element): void {
  const view = scroller.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  if (box.bottom < view.top || box.top > view.bottom) scrollContainerToBox(scroller, box);
  if (el instanceof SVGElement) {
    scrollFigureHorizontally(el);
    flashDiagramElement(el);
  } else if (el instanceof HTMLElement) {
    flashHtmlElement(el);
  }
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
      const scoped = diagramElements(scroller, `[data-anchor="${CSS.escape(figure)}"]`, element);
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

  scrollContainerToBox(scroller, target.getBoundingClientRect());

  requestAnimationFrame(() => {
    const settled = findTarget();
    if (!settled) return;
    revealAndFlash(scroller, settled);
  });
  return true;
}

const HIGHLIGHT_NAME = "botdepot-quote-flash";
let highlightTimer: number | undefined;

/** Find a DOM `Range` matching `needle` inside `root`, normalizing runs of whitespace. */
function findTextRange(root: Element, rawNeedle: string): Range | null {
  const needle = unclipQuote(rawNeedle).replace(/\s+/g, " ").trim();
  if (!needle) return null;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let normalized = "";
  const map: Array<{ node: Text; offset: number } | null> = [];
  let prevSpace = true;
  let prevBlock: Element | null = null;

  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const textNode = current as Text;
    if (textNode.parentElement?.closest(".message-meta, .reference-chips")) continue;
    const block =
      textNode.parentElement?.closest("p, li, blockquote, pre, tr, h1, h2, h3, h4, h5, h6, div") ??
      null;
    if (prevBlock && block !== prevBlock && !prevSpace) {
      normalized += " ";
      map.push(null);
      prevSpace = true;
    }
    prevBlock = block;
    const value = textNode.nodeValue ?? "";
    for (let i = 0; i < value.length; i++) {
      const ch = value[i];
      if (/\s/.test(ch)) {
        if (!prevSpace) {
          normalized += " ";
          map.push({ node: textNode, offset: i });
          prevSpace = true;
        }
      } else {
        normalized += ch;
        map.push({ node: textNode, offset: i });
        prevSpace = false;
      }
    }
  }

  const startIdx = normalized.indexOf(needle);
  if (startIdx < 0) return null;
  let endIdx = startIdx + needle.length - 1;
  let sIdx = startIdx;
  while (sIdx <= endIdx && !map[sIdx]) sIdx++;
  while (endIdx >= sIdx && !map[endIdx]) endIdx--;
  const start = map[sIdx];
  const end = map[endIdx];
  if (!start || !end) return null;

  const range = document.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset + 1);
  return range;
}

/** Ensure the `::highlight` rule exists and matches the current light/dark theme token. */
function ensureHighlightStyle(): void {
  const probe = document.createElement("span");
  probe.className = stylex.props(styles.highlightProbe).className ?? "";
  document.body.appendChild(probe);
  const bg = getComputedStyle(probe).backgroundColor;
  probe.remove();

  let styleEl = document.getElementById("botdepot-quote-highlight-style");
  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.id = "botdepot-quote-highlight-style";
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = `::highlight(${HIGHLIGHT_NAME}) { background-color: ${bg}; }`;
}

/** Briefly highlight a DOM `Range` using CSS Custom Highlights, falling back to flashing its block. */
function flashRange(range: Range, fallbackEl: HTMLElement): void {
  if (typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined") {
    ensureHighlightStyle();
    const highlights = CSS.highlights;
    highlights.set(HIGHLIGHT_NAME, new Highlight(range));
    if (highlightTimer !== undefined) window.clearTimeout(highlightTimer);
    highlightTimer = window.setTimeout(() => {
      highlights.delete(HIGHLIGHT_NAME);
      highlightTimer = undefined;
    }, 1800);
    return;
  }
  const block =
    (range.startContainer instanceof Element
      ? range.startContainer
      : range.startContainer.parentElement
    )?.closest<HTMLElement>("p, li, blockquote, pre, tr") ?? fallbackEl;
  flashHtmlElement(block);
}

/** Scroll `.timeline-scroller` directly (never `scrollIntoView`) to reveal `ref`, then flash it. */
export function jumpToReferenceInTimeline(ref: Exclude<PromptReference, { kind: "lines" }>): void {
  const scroller = document.querySelector<HTMLElement>(".timeline-scroller");
  if (!scroller) return;

  const findTarget = (): Element | null => {
    if (ref.kind === "diagram") {
      const item = ref.itemId ? `[data-item-id="${CSS.escape(ref.itemId)}"] ` : "";
      const figure = `figure[data-figure-id="${CSS.escape(ref.diagramId)}"]`;
      const find = (scope: string) =>
        ref.elementId === undefined
          ? scroller.querySelector(`${scope}${figure}`)
          : (diagramElements(scroller, `${scope}${figure}`, ref.elementId)[0] ?? null);
      return (item && find(item)) || find("");
    }
    if (ref.itemId) {
      return scroller.querySelector(`[data-item-id="${CSS.escape(ref.itemId)}"]`);
    }
    return null;
  };

  const target = findTarget();
  if (!target) return;

  const initialRange = ref.kind === "quote" ? findTextRange(target, ref.text) : null;
  scrollContainerToBox(
    scroller,
    initialRange ? initialRange.getBoundingClientRect() : target.getBoundingClientRect(),
  );

  // Re-check after one frame in case `content-visibility: auto` laid out the turn.
  requestAnimationFrame(() => {
    const settled = findTarget();
    if (!settled) return;
    if (ref.kind === "quote" && settled instanceof HTMLElement) {
      const range = findTextRange(settled, ref.text);
      const box = range ? range.getBoundingClientRect() : settled.getBoundingClientRect();
      const view = scroller.getBoundingClientRect();
      if (box.bottom < view.top || box.top > view.bottom) {
        scrollContainerToBox(scroller, box);
      }
      if (range) flashRange(range, settled);
      else flashHtmlElement(settled);
      return;
    }
    revealAndFlash(scroller, settled);
  });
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
  highlightProbe: {
    position: "fixed",
    visibility: "hidden",
    pointerEvents: "none",
    backgroundColor: `color-mix(in srgb, ${theme.accent} 28%, transparent)`,
  },
});
