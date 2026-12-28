/** The pictures after each step of an animation: saved for the report, and as the judge gets them. */
import type { Recording } from "../../../src/figure/recording.ts";
import { animationStill } from "../../../src/server/documents/animation-picture.ts";
import { fileName, type RunFolder } from "../shared/run-folder.ts";
import type { Checked } from "./check.ts";
import type { JudgeStep } from "./judge.ts";
import type { StepReport } from "./report.ts";
import { chosenIn, partsOf, tellSteps, travelText } from "./steps.ts";

/** The name of a step for the judge: its number, after that of its run when there are several. */
const keyOf = ({ runs }: Recording, run: number, step: number) =>
  `${runs.length > 1 ? `${run + 1}.` : ""}${step}`;

/**
 * Saves the picture after every step of every choice in the folder `base` of the run, and returns the document section with them
 * and what the recording tells about each step.
 */
export async function saveStills(folder: RunFolder, base: string, { source, playable }: Checked) {
  if (!playable) return { section: "Nothing was recorded.\n" };
  const { recording } = playable;
  const lines: string[] = [];
  const steps: StepReport[] = [];
  const parts = await partsOf(source.json);
  for (const [i, run] of recording.runs.entries()) {
    const chosen = chosenIn(run);
    if (chosen) lines.push(`**${chosen}**`);
    const facts = tellSteps(recording, run, parts);
    let before: Uint8Array | undefined;
    let fileBefore = "";
    for (let step = 0; step <= run.steps.length; step++) {
      const { data } = await animationStill(recording, source.json, {
        step,
        choices: new Map(run.choices),
        theme: "light",
        format: "png",
      });
      const name = fileName(`${chosen && `${chosen}-`}step-${step}.png`);
      const file = folder.save(`${base}/${name}`, data);
      const told = facts[step - 1];
      const isSame = before !== undefined && Buffer.from(before).equals(data);
      before = data;
      lines.push(`${step}. ${told?.text ?? "Before the steps."}`);
      if (told) {
        steps.push({
          ...told,
          key: keyOf(recording, i, step),
          picture: file,
          before: fileBefore,
          isSame,
        });
        const notes = [
          ...told.travelled.map((one) => `Travelled: ${travelText(one)}.`),
          ...(isSame ? ["**The picture equals the one before.**"] : []),
          ...(told.vanished ? ["**The picture shows nothing of this step.**"] : []),
        ];
        if (notes.length) lines.push(notes.map((note) => `- ${note}`).join("\n"));
      }
      lines.push(`![Step ${step}](${file})`);
      fileBefore = file;
    }
  }
  return { section: `${lines.join("\n\n")}\n`, steps };
}

/** The steps of a figure as the judge gets them. What several choices share is there
 * once, and pictures are at half their size unless `isFullSize`. */
export async function judgeSteps(
  { source, playable }: Checked,
  isFullSize: boolean,
): Promise<JudgeStep[]> {
  if (!playable) return [];
  const { recording } = playable;
  const parts = await partsOf(source.json);
  const seen = new Set<string>();
  const steps: JudgeStep[] = [];
  for (const [i, run] of recording.runs.entries()) {
    const facts = tellSteps(recording, run, parts);
    for (let step = 0; step <= run.steps.length; step++) {
      const soFar = [run.start, ...run.steps.slice(0, step)].join();
      if (seen.has(soFar)) continue;
      seen.add(soFar);
      const { data, width, height } = await animationStill(recording, source.json, {
        step,
        choices: new Map(run.choices),
        theme: "light",
        format: "png",
        ...(!isFullSize && { width: Math.round(recording.width) }),
      });
      const told = facts[step - 1];
      const key = keyOf(recording, i, step);
      steps.push({
        key,
        chosen: chosenIn(run),
        png: data,
        width,
        height,
        ...(told && { facts: told }),
      });
    }
  }
  return steps;
}
