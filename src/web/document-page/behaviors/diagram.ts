/** Script of an exported page: the steps of its diagrams, and their legends. */
import { elementState, type StepView } from "../../../diagram-next/step-view.ts";
import { attachLegendHover } from "../../ui/diagram/legend-hover.ts";
import {
  buttonBetween,
  eventElement,
  lightButton,
  revealFocused,
  type StepButton,
  showStates,
  stepAbout,
  stepBar,
  stepByDrawingKey,
  stepByKey,
} from "../../ui/diagram/stepping.ts";
import { eachDiagram } from "./page-diagrams.ts";

eachDiagram("diagram", (host, root, data) => {
  const view: StepView = {
    steps: data.steps.map((ids) => ({ elements: new Set(ids), whole: !ids.length })),
    active: undefined,
    build: data.build,
    stepOnly: new Set(data.stepOnly),
    ends: new Map(Object.entries(data.ends)),
  };
  const show = () => showStates(root, (element) => elementState(element, view));
  attachLegendHover(root, (entry) => {
    view.preview = entry === undefined ? undefined : data.legend[entry];
    show();
  });

  const buttonBar = document.querySelector<HTMLTemplateElement>("[data-step-buttons]")?.content;
  const controls = host.closest("figure")?.querySelector<HTMLElement>("[data-all]");
  const texts = controls?.querySelector("ol")?.children;
  const mark = controls?.querySelector(":scope > [data-step-bar]");
  if (!controls || !texts || !mark || !buttonBar) return;
  mark.replaceWith(buttonBar.cloneNode(true));
  for (const template of controls.querySelectorAll<HTMLTemplateElement>(":scope > template"))
    template.replaceWith(template.content);
  const segments = [...controls.querySelectorAll<HTMLElement>("[data-step]")];
  const button = (name: StepButton) =>
    controls.querySelector(`[data-button=${name}]`) as HTMLButtonElement;
  const buttons = { previous: button("previous"), next: button("next"), reset: button("reset") };
  const count = controls.querySelector("[data-count]");

  /** Writes the open step into the attributes that `StepControls` renders in the app. */
  const showControls = () => {
    const { active } = view;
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
  const go = (step: number | undefined) => {
    const before = view.active;
    if (step === before) return;
    view.active = step;
    show();
    showControls();
    lightButton(buttons[buttonBetween(before, step)]);
    revealFocused(host);
  };
  const walk = () => ({ active: view.active, count: texts.length, go });

  segments.forEach((segment, i) => {
    segment.title = `${i + 1}. ${texts[i]?.textContent}`;
    segment.onclick = () => go(i);
  });
  for (const name of ["previous", "next", "reset"] as const)
    buttons[name].onclick = () => go(stepBar(view.active, texts.length)[name].step);
  // As in the app: after a click by pointer or an arrow key in here, the arrow keys step on.
  const takeFocus = () => controls.focus({ preventScroll: true });
  controls.addEventListener("click", (event) => event.detail > 0 && takeFocus());
  controls.addEventListener("keydown", (event) => {
    if (stepByKey(event, walk())) takeFocus();
  });
  host.addEventListener("click", (event) => {
    const step = stepAbout(eventElement(event)?.dataset.id, view.steps, view.active);
    if (step !== undefined) go(step);
  });
  host.addEventListener("keydown", (event) => stepByDrawingKey(event, walk()));

  controls.tabIndex = -1;
  host.tabIndex = 0;
  root.querySelector("svg")?.setAttribute("data-pick", "");
  controls.removeAttribute("data-all");
  showControls();
});
