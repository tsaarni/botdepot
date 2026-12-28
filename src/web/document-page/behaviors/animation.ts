/** Script of an exported page: plays its animations, and lets the reader pick their options. */
import { type RecordedRun, type Recording, runWith } from "../../../figure/recording.ts";
import { createPlayer } from "../../views/diagram/player.ts";
import { eachDiagram } from "./page-diagrams.ts";
import { onStep, openStep } from "./step-events.ts";

eachDiagram<Recording>("animation", (host, root, recording) => {
  const player = createPlayer(host, root, recording);
  const card = host.parentElement as HTMLElement;
  /** The steps of each run; a run without steps has none. */
  const areas = [...card.querySelectorAll<HTMLElement>(":scope > [data-run]")];
  const controls = areas.map((area) => area.querySelector("[data-behavior=steps]"));
  controls.forEach((one, i) => {
    const run = recording.runs[i] as RecordedRun;
    if (one) onStep(one, (step) => player.go(run, step === undefined ? 0 : step + 1));
  });

  const chosen = new Map<string, string>();
  const template = card.querySelector<HTMLTemplateElement>(":scope > template");
  template?.replaceWith(template.content);
  const options = [...card.querySelectorAll<HTMLElement>("[data-option]")];
  const radiosOf = (option: Element) => [...option.querySelectorAll<HTMLElement>("[role=radio]")];
  const choose = (name: string, value: string) => {
    chosen.set(name, value);
    const run = runWith(recording, chosen);
    if (!run) return;
    areas.forEach((area, i) => {
      area.hidden = recording.runs[i] !== run;
    });
    const values = new Map(run.choices);
    for (const option of options) {
      const shown = values.get(option.dataset.option ?? "");
      option.hidden = shown === undefined;
      for (const radio of radiosOf(option)) {
        const isChosen = radio.textContent === shown;
        radio.setAttribute("aria-checked", String(isChosen));
        radio.tabIndex = isChosen ? 0 : -1;
      }
    }
    const own = controls[recording.runs.indexOf(run)];
    if (own) openStep(own, undefined);
    else player.go(run, 0);
  };
  for (const option of options) {
    const radios = radiosOf(option);
    const pick = (radio: HTMLElement) =>
      choose(option.dataset.option ?? "", radio.textContent ?? "");
    for (const radio of radios) radio.onclick = () => pick(radio);
    option.addEventListener("keydown", (event) => {
      const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      const at = radios.indexOf(event.target as HTMLElement);
      const next = by && at >= 0 && radios.at((at + by) % radios.length);
      if (!next) return;
      event.preventDefault();
      pick(next);
      next.focus();
    });
  }
});
