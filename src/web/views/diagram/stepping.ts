/**
 * Walking through a figure's steps, without React: what keys, clicks, and buttons do, and how the
 * open step shows in the drawing. The app's figures and the script of an exported page both use it.
 */
import type { ElementState, StepFocus } from "../../../diagram-next/step-view.ts";

/** The open step and how to leave it. Steps count from 0; undefined is the whole figure. */
export interface Walk {
  active: number | undefined;
  count: number;
  go: (step: number | undefined) => void;
}

type KeyPress = Pick<
  KeyboardEvent,
  "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "preventDefault"
>;

/**
 * Moves one step on `→` or `←`, as the buttons do, and takes the key. False for any other key, or
 * one with a modifier.
 */
export function stepByKey(event: KeyPress, { active, count, go }: Walk): boolean {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return false;
  event.preventDefault();
  const step = event.key === "ArrowRight" ? (active ?? -1) + 1 : (active ?? 0) - 1;
  if (step >= 0 && step < count) go(step);
  return true;
}

/** The keys of the drawing itself: those of `stepByKey`, and Escape, which leaves the steps. */
export function stepByDrawingKey(event: KeyPress, walk: Walk): void {
  if (stepByKey(event, walk) || event.key !== "Escape" || walk.active === undefined) return;
  walk.go(undefined);
  event.preventDefault();
}

/** The step a click on `element` opens: the next one about it, or the first after the last. */
export function stepAbout(
  element: string | undefined,
  steps: readonly StepFocus[],
  active: number | undefined,
): number | undefined {
  if (element === undefined) return undefined;
  const about = steps.flatMap((step, i) => (step.elements.has(element) ? [i] : []));
  return about.find((i) => active === undefined || i > active) ?? about[0];
}

export type StepButton = "previous" | "next" | "reset";

/** What the buttons under a figure do and say while step `active` is open. */
export function stepBar(active: number | undefined, count: number) {
  const started = active !== undefined;
  return {
    previous: { disabled: !active, step: (active ?? 1) - 1 },
    next: {
      disabled: active === count - 1,
      step: started ? active + 1 : 0,
      label: started ? "Next step" : "Start steps",
    },
    reset: { disabled: !started, step: undefined },
    count: started ? `${active + 1} / ${count}` : `${count} steps`,
  };
}

/** The button that leads from step `before` to step `after`. */
export function buttonBetween(before: number | undefined, after: number | undefined): StepButton {
  if (after === undefined) return "reset";
  return before === undefined || after > before ? "next" : "previous";
}

/** How long a button stays lit after its step, in ms. */
const LIT_MS = 150;

/** Lights a button for a moment, in the colors its bar sets as `--lit-background` and `--lit-text`. */
export function lightButton(button: Element | null | undefined): void {
  // Opaque, since the button may have turned disabled with this step.
  const lit = { backgroundColor: "var(--lit-background)", color: "var(--lit-text)", opacity: 1 };
  // The same look at both ends: it goes on and off without a fade.
  button?.animate([lit, lit], LIT_MS);
}

/** The element under a pointer or key event: its `data-id` group, found through the shadow root. */
export function eventElement(event: Event): SVGElement | undefined {
  return event
    .composedPath()
    .find((t): t is SVGElement => t instanceof SVGElement && t.dataset.id !== undefined);
}

/** Sets the state of each element in a diagram's shadow root. */
export function showStates(root: ShadowRoot, stateOf: (element: string) => ElementState): void {
  for (const el of root.querySelectorAll<SVGElement>("[data-id]")) {
    const state = stateOf(el.dataset.id ?? "");
    if (state) el.dataset.state = state;
    else delete el.dataset.state;
  }
}

/** Scrolls a diagram that is wider than its card so that the focused elements are in view. */
export function revealFocused(host: Element | null): void {
  const scroller = host?.closest<HTMLElement>(".figure-scroll");
  if (!host || !scroller || scroller.scrollWidth <= scroller.clientWidth) return;
  const boxes = [...(host.shadowRoot?.querySelectorAll("[data-state=focus]") ?? [])].map((e) =>
    e.getBoundingClientRect(),
  );
  if (!boxes.length) return;
  const left = Math.min(...boxes.map((b) => b.left));
  const right = Math.max(...boxes.map((b) => b.right));
  const view = scroller.getBoundingClientRect();
  if (left >= view.left && right <= view.right) return;
  scroller.scrollBy({ left: (left + right) / 2 - (view.left + view.right) / 2 });
}
