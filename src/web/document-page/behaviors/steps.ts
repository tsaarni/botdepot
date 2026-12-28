/** Script of an exported page: the controls below its figures with steps, which `StepControls` rendered. */
import {
  buttonBetween,
  lightButton,
  type StepButton,
  stepBar,
  stepByDrawingKey,
  stepByKey,
  type Walk,
} from "../../views/diagram/stepping.ts";
import { onOpenStep, sendStep } from "./step-events.ts";

/** Makes `controls` work as in the app, by its line, its buttons, and the arrow keys in it and in the drawing. */
function start(controls: HTMLElement): void {
  const buttonBar = document.querySelector<HTMLTemplateElement>("[data-step-buttons]")?.content;
  const texts = controls.querySelector("ol")?.children;
  const mark = controls.querySelector<HTMLElement>(":scope > [data-step-bar]");
  if (!texts || !mark || !buttonBar) return;
  mark.replaceWith(buttonBar.cloneNode(true));
  for (const template of controls.querySelectorAll<HTMLTemplateElement>(":scope > template"))
    template.replaceWith(template.content);
  const segments = [...controls.querySelectorAll<HTMLElement>("[data-step]")];
  const button = (name: StepButton) =>
    controls.querySelector(`[data-button=${name}]`) as HTMLButtonElement;
  const buttons = { previous: button("previous"), next: button("next"), reset: button("reset") };
  buttons.reset.title = mark.dataset.stepBar ?? "";
  buttons.reset.setAttribute("aria-label", buttons.reset.title);
  const count = controls.querySelector("[data-count]");
  let active: number | undefined;

  /** Writes the open step into the attributes that `StepControls` renders in the app. */
  const show = () => {
    const bar = stepBar(active, texts.length);
    controls.toggleAttribute("data-ahead", active === undefined);
    segments.forEach((segment, i) => {
      if (i === active) segment.setAttribute("aria-current", "step");
      else segment.removeAttribute("aria-current");
      segment.toggleAttribute("data-done", active !== undefined && i < active);
      texts[i]?.toggleAttribute("data-shown", i === (active ?? 0));
    });
    for (const name of ["previous", "next", "reset"] as const)
      buttons[name].disabled = bar[name].disabled;
    buttons.next.setAttribute("aria-label", bar.next.label);
    if (count) count.textContent = bar.count;
  };
  /** `isMove` is false for a start over that no button made. */
  const go = (step: number | undefined, isMove = true) => {
    const before = active;
    active = step;
    sendStep(controls, step);
    if (step === before) return;
    show();
    if (isMove) lightButton(buttons[buttonBetween(before, step)]);
  };
  const walk = (): Walk => ({ active, count: texts.length, go });

  segments.forEach((segment, i) => {
    segment.title = `${i + 1}. ${texts[i]?.textContent}`;
    segment.onclick = () => go(i);
  });
  for (const name of ["previous", "next", "reset"] as const)
    buttons[name].onclick = () => go(stepBar(active, texts.length)[name].step);
  // As in the app: after a click by pointer or an arrow key in here, the arrow keys step on.
  const takeFocus = () => controls.focus({ preventScroll: true });
  controls.addEventListener("click", (event) => event.detail > 0 && takeFocus());
  controls.addEventListener("keydown", (event) => {
    if (stepByKey(event, walk())) takeFocus();
  });
  controls.tabIndex = -1;
  const drawing = controls
    .closest("figure")
    ?.querySelector<HTMLElement>("[data-behavior~=diagram],[data-behavior~=animation]");
  if (drawing) drawing.tabIndex = 0;
  drawing?.addEventListener("keydown", (event) => {
    // An animation has controls for each run, and shows those of one.
    if (!controls.closest("[hidden]")) stepByDrawingKey(event, walk());
  });
  // A figure asks for no step when another choice starts it over.
  onOpenStep(controls, (step) => go(step, step !== undefined));
  controls.removeAttribute("data-all");
  show();
}

for (const controls of document.querySelectorAll<HTMLElement>("[data-behavior=steps]"))
  start(controls);
