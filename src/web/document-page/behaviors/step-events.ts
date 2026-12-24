/**
 * How the script of the step controls, `steps.ts`, and those of the figures talk, each a script of
 * its own in the page: by events on the controls. Nothing is sent before the reader acts, so the
 * scripts may start in any order.
 */

/** A step of a figure from 0; null for none, before the first one. */
type Step = number | null;

/** Calls `show` with each step that the reader opens in `controls`, also the one that shows already. */
export function onStep(controls: Element, show: (step: number | undefined) => void): void {
  controls.addEventListener("step", (event) => {
    show((event as CustomEvent<Step>).detail ?? undefined);
  });
}
export function sendStep(controls: Element, step: number | undefined): void {
  controls.dispatchEvent(new CustomEvent<Step>("step", { detail: step ?? null }));
}

/** Calls `open` when a figure asks its controls to open a step. */
export function onOpenStep(controls: Element, open: (step: number | undefined) => void): void {
  controls.addEventListener("open-step", (event) => {
    open((event as CustomEvent<Step>).detail ?? undefined);
  });
}
export function openStep(controls: Element, step: number | undefined): void {
  controls.dispatchEvent(new CustomEvent<Step>("open-step", { detail: step ?? null }));
}
