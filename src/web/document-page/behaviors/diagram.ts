/** Script of an exported page: the steps of its diagrams, and their legends. */
import { elementState, type StepView } from "../../../diagram-next/step-view.ts";
import { attachLegendHover } from "../../views/diagram/legend-hover.ts";
import {
  eventElement,
  revealFocused,
  showStates,
  stepAbout,
} from "../../views/diagram/stepping.ts";
import { eachDiagram } from "./page-diagrams.ts";
import { onStep, openStep } from "./step-events.ts";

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

  const controls = host.closest("figure")?.querySelector("[data-behavior=steps]");
  if (!controls) return;
  onStep(controls, (step) => {
    view.active = step;
    show();
    revealFocused(host);
  });
  host.addEventListener("click", (event) => {
    const step = stepAbout(eventElement(event)?.dataset.id, view.steps, view.active);
    if (step !== undefined) openStep(controls, step);
  });
  root.querySelector("svg")?.setAttribute("data-pick", "");
});
