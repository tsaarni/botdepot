/** Context for attaching chat quotes, file lines, and diagram elements to the prompt and jumping back to them. */
import * as stylex from "@stylexjs/stylex";
import { createContext, useContext } from "react";
import type { PromptReference } from "../protocol/ws-ui.ts";
import { flashElement } from "./diagram/element.tsx";
import { theme } from "./style/theme.stylex.ts";
import {
  flashHtmlElement,
  scrollContainerToBox,
  scrollFigureHorizontally,
} from "./timeline-jump.ts";

export interface PromptReferenceContextValue {
  /** Whether the session is live and accepts new references. */
  canAttach: boolean;
  /** Attach a reference chip to the composer, expand the dock, and focus the prompt. */
  attachReference: (ref: PromptReference) => void;
  /** Show the floating Quote pill at viewport coordinates `(left, top)` to attach `ref`. */
  offerReference?: (ref: PromptReference, anchor: { left: number; top: number }) => void;
  /**
   * Show what `ref` points to and flash it: a diagram element or message in the timeline, or
   * quoted lines in the file drawer.
   */
  jumpToReference: (ref: PromptReference) => void;
}

export const PromptReferenceContext = createContext<PromptReferenceContextValue | null>(null);

export function usePromptReferences(): PromptReferenceContextValue | null {
  return useContext(PromptReferenceContext);
}

const HIGHLIGHT_NAME = "botdepot-quote-flash";
let highlightTimer: number | undefined;

/** Find a DOM `Range` matching `needle` inside `root`, normalizing runs of whitespace. */
function findTextRange(root: Element, rawNeedle: string): Range | null {
  const needle = rawNeedle
    .replace(/… \(truncated\)$/, "")
    .replace(/\s+/g, " ")
    .trim();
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
      const selector =
        ref.elementId === undefined
          ? `figure[data-figure-id="${CSS.escape(ref.diagramId)}"]`
          : `[data-element-id="${CSS.escape(ref.elementId)}"]`;
      if (ref.itemId) {
        const scoped = scroller.querySelector(
          `[data-item-id="${CSS.escape(ref.itemId)}"] ${selector}`,
        );
        if (scoped) return scoped;
      }
      return scroller.querySelector(selector);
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
    const view = scroller.getBoundingClientRect();
    const box = settled.getBoundingClientRect();
    if (box.bottom < view.top || box.top > view.bottom) {
      scrollContainerToBox(scroller, box);
    }
    if (settled instanceof SVGElement) {
      scrollFigureHorizontally(settled);
      flashElement(settled);
    } else if (settled instanceof HTMLElement) {
      flashHtmlElement(settled);
    }
  });
}

const styles = stylex.create({
  highlightProbe: {
    position: "fixed",
    visibility: "hidden",
    pointerEvents: "none",
    backgroundColor: `color-mix(in srgb, ${theme.accent} 28%, transparent)`,
  },
});
