/** Context for attaching chat text quotes and diagram elements to the prompt and jumping back to them. */
import * as stylex from "@stylexjs/stylex";
import { createContext, useContext } from "react";
import type { PromptReference } from "../protocol/ws-ui.ts";
import { flashElement } from "./diagram/element.tsx";
import { radius, theme } from "./style/theme.stylex.ts";

export type NewPromptReference =
  | Omit<Extract<PromptReference, { kind: "quote" }>, "id">
  | Omit<Extract<PromptReference, { kind: "diagram" }>, "id">;

export interface PromptReferenceContextValue {
  /** Whether the session is live and accepts new references. */
  canAttach: boolean;
  /** Attach a reference chip to the composer, expand the dock, and focus the prompt. */
  attachReference: (ref: NewPromptReference) => void;
  /** Scroll the timeline to the referenced diagram element or message and flash it. */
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
  flashItem(block);
}

/** Briefly highlight a timeline item with StyleX theme tokens. */
function flashItem(el: HTMLElement): void {
  const classes = stylex.props(styles.arrived).className?.split(" ").filter(Boolean) ?? [];
  if (classes.length === 0) return;
  el.classList.add(...classes);
  window.setTimeout(() => el.classList.remove(...classes), 1800);
}

/** Scroll `.timeline-scroller` directly (never `scrollIntoView`) to reveal `ref`, then flash it. */
export function jumpToReferenceInTimeline(ref: PromptReference): void {
  const scroller = document.querySelector<HTMLElement>(".timeline-scroller");
  if (!scroller) return;

  const findTarget = (): Element | null => {
    if (ref.kind === "diagram") {
      if (ref.itemId) {
        const scoped = scroller.querySelector(
          `[data-item-id="${CSS.escape(ref.itemId)}"] [data-element-id="${CSS.escape(ref.elementId)}"]`,
        );
        if (scoped) return scoped;
      }
      return scroller.querySelector(`[data-element-id="${CSS.escape(ref.elementId)}"]`);
    }
    if (ref.itemId) {
      return scroller.querySelector(`[data-item-id="${CSS.escape(ref.itemId)}"]`);
    }
    return null;
  };

  const target = findTarget();
  if (!target) return;

  const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const scrollVerticalToBox = (box: DOMRect, behavior: ScrollBehavior) => {
    const view = scroller.getBoundingClientRect();
    const delta = box.top + box.height / 2 - (view.top + view.height / 2);
    scroller.scrollBy({ top: delta, behavior });
  };

  const scrollHorizontal = (el: Element) => {
    const figScroller = el.closest<HTMLElement>(".figure-scroll");
    if (!figScroller || figScroller.scrollWidth <= figScroller.clientWidth) return;
    const view = figScroller.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    if (box.left >= view.left && box.right <= view.right) return;
    figScroller.scrollBy({
      left: (box.left + box.right) / 2 - (view.left + view.right) / 2,
      behavior: smooth ? "smooth" : "auto",
    });
  };

  const initialRange = ref.kind === "quote" ? findTextRange(target, ref.text) : null;
  scrollVerticalToBox(
    initialRange ? initialRange.getBoundingClientRect() : target.getBoundingClientRect(),
    smooth ? "smooth" : "auto",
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
        scrollVerticalToBox(box, "auto");
      }
      if (range) flashRange(range, settled);
      else flashItem(settled);
      return;
    }
    const view = scroller.getBoundingClientRect();
    const box = settled.getBoundingClientRect();
    if (box.bottom < view.top || box.top > view.bottom) {
      scrollVerticalToBox(box, "auto");
    }
    if (settled instanceof SVGElement) {
      scrollHorizontal(settled);
      flashElement(settled);
    } else if (settled instanceof HTMLElement) {
      flashItem(settled);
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
  arrived: {
    outlineStyle: "solid",
    outlineWidth: 2,
    outlineColor: theme.accentStrong,
    outlineOffset: 3,
    borderRadius: radius.md,
  },
});
