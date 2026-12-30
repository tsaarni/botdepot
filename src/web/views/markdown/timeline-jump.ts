/** Jumps within the timeline or a rendered document: to `#anchor` targets, text, and quoted references. */
import { looseAnchor, parseAnchorTarget } from "../../../document/anchors.ts";
import type { PromptReference } from "../../../protocol/ws-ui.ts";
import { type FileTarget, parseFileLinkHref } from "../../../shared/file-links.ts";
import { flash } from "../../base/flash.ts";
import { unclipQuote } from "../../data/prompt-references.ts";
import { diagramElements } from "../diagram/svg-diagram-view.tsx";
import { parseArtifactDataUrl } from "./artifact-links.ts";

/** What a flash covers for `el`: a figure's card rather than the figure with its caption. */
function flashTarget(el: Element): Element {
  return (el.tagName === "FIGURE" && el.querySelector(".figure-card")) || el;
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
function revealAndFlash(scroller: HTMLElement, el: Element | Range): void {
  const view = scroller.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  if (box.bottom < view.top || box.top > view.bottom) scrollContainerToBox(scroller, box);
  if (el instanceof SVGElement) scrollFigureHorizontally(el);
  flash(el instanceof Element ? flashTarget(el) : el, scroller);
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

/** What scrolls the timeline, and a rendered document in the file drawer. */
const SCROLLERS = ".timeline-scroller, .file-drawer-body";

/** Jump from a clicked `#anchor` link to a heading, diagram, or diagram element in the same view. */
export function jumpToAnchor(linkEl: HTMLElement, rawHash: string): boolean {
  const scroller = linkEl.closest<HTMLElement>(SCROLLERS);
  return scroller !== null && revealAnchor(scroller, rawHash, linkEl);
}

/**
 * Scroll `scroller` to the heading, diagram, or diagram element `rawHash` names and flash it: the
 * one nearest before `origin`, or the first. Returns false when there is none.
 */
export function revealAnchor(
  scroller: HTMLElement,
  rawHash: string,
  origin: Element = scroller,
): boolean {
  const parsed = parseAnchorTarget(rawHash);
  if (!parsed) return false;

  const findTarget = (): Element | null => {
    if (parsed.diagramElement) {
      const { figure, element } = parsed.diagramElement;
      const scoped = diagramElements(scroller, `[data-anchor="${CSS.escape(figure)}"]`, element);
      if (scoped.length > 0) return pickNearestTarget(scoped, origin);
    }
    const exact = [...scroller.querySelectorAll(`[data-anchor="${CSS.escape(parsed.target)}"]`)];
    if (exact.length > 0) return pickNearestTarget(exact, origin);

    if (parsed.loose) {
      const loose = [...scroller.querySelectorAll<HTMLElement>("[data-anchor]")].filter(
        (el) => looseAnchor(el.dataset.anchor ?? "") === parsed.loose,
      );
      if (loose.length > 0) return pickNearestTarget(loose, origin);
    }
    const byId = [...scroller.querySelectorAll(`[id="${CSS.escape(parsed.target)}"]`)];
    return pickNearestTarget(byId, origin);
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

/**
 * Scroll a rendered document in `scroller` to `text` and flash it: the match whose source lines
 * are nearest to `line`, since edits move lines, else the block now at that line. Returns whether
 * the text was found.
 */
export function revealText(scroller: HTMLElement, text: string, line: number): boolean {
  const blocks = [...scroller.querySelectorAll<HTMLElement>("[data-lines]")]
    .map((el) => ({ el, distance: Math.abs(Number.parseInt(el.dataset.lines ?? "", 10) - line) }))
    .sort((a, b) => a.distance - b.distance);
  let target: Element | Range | null = null;
  for (const { el } of blocks) {
    target = findTextRange(el, text);
    if (target) break;
  }
  // Text selected across blocks is in none of them.
  target ??= findTextRange(scroller, text);
  const found = target !== null;
  target ??= blocks[0]?.el ?? null;
  if (!target) return false;
  scrollContainerToBox(scroller, target.getBoundingClientRect());
  flash(target, scroller);
  return found;
}

/**
 * Scroll the timeline to the first of `itemIds` that shows and flash its link to, or excerpt of, a
 * file that `isFile` accepts, or the whole item when it has none.
 */
export function revealFileLink(
  itemIds: readonly string[],
  isFile: (target: FileTarget) => boolean,
): void {
  revealInItem(itemIds, (item) =>
    [...item.querySelectorAll<HTMLElement>("a, [data-file]")].find((el) => {
      const href = el.dataset.file ?? el.getAttribute("href") ?? "";
      const artifactId = parseArtifactDataUrl(href);
      const target = artifactId ? { path: "", artifactId } : parseFileLinkHref(href);
      return target !== null && isFile(target);
    }),
  );
}

/** Scroll the timeline to the first of `itemIds` that shows and flash `text` in it, or the whole item without it. */
export function revealItemText(itemIds: readonly string[], text: string): void {
  revealInItem(itemIds, (item) => findTextRange(item, text));
}

/** Scroll the timeline to the first of `itemIds` that shows and flash what `find` returns in it, else the item. */
function revealInItem(
  itemIds: readonly string[],
  find: (item: Element) => Element | Range | null | undefined,
): void {
  const scroller = document.querySelector<HTMLElement>(".timeline-scroller");
  if (!scroller) return;
  const findTarget = (): Element | Range | null => {
    for (const id of itemIds) {
      const item = scroller.querySelector(`[data-item-id="${CSS.escape(id)}"]`);
      if (item) return find(item) ?? item;
    }
    return null;
  };
  // Again on the next frames: turns are laid out as they come into view, and a timeline that was
  // following its end goes there once more.
  const settle = (frames: number) => {
    const target = findTarget();
    if (!target) return;
    if (frames === 0) {
      revealAndFlash(scroller, target);
      return;
    }
    scrollContainerToBox(scroller, target.getBoundingClientRect());
    requestAnimationFrame(() => settle(frames - 1));
  };
  settle(4);
}

/** Scroll `.timeline-scroller` directly (never `scrollIntoView`) to reveal `ref`, then flash it. */
export function jumpToReferenceInTimeline(
  ref: Exclude<PromptReference, { kind: "lines" | "page-context" }>,
): void {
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
      flash(range ?? settled, scroller);
      return;
    }
    revealAndFlash(scroller, settled);
  });
}
