/** A still picture of an animation after any step of any run. */
import { type Recording, runWith } from "../../figure/recording.ts";
import { colorCode } from "./animation-code.ts";
import { stillPicture } from "./animation-stage.ts";
import { compileInTheme, picturePaintsOnce } from "./diagram-picture.ts";
import { highlightCodeLines } from "./highlight.ts";
import { lucideIcons } from "./lucide-icons.ts";
import { encodePicture, type PictureFile, type PictureFormat } from "./picture-file.ts";
import type { PictureTheme } from "./theme-values.ts";

export interface StillOptions {
  /** The number of steps that have played; 0 for the first picture. */
  step: number;
  /** The value of each option by name; others have their first. */
  choices: ReadonlyMap<string, string>;
  theme: PictureTheme;
  format: PictureFormat;
  /** Of the file, in pixels; without it, a PNG is twice the size of the stage. */
  width?: number;
}

/**
 * Draws `recording`, which starts from the diagram with the JSON `source`. Throws when there is no
 * such step or choice, or when the diagram does not compile.
 */
export async function animationStill(
  recording: Recording,
  source: string | undefined,
  { step, choices, theme, format, width }: StillOptions,
): Promise<PictureFile> {
  for (const [name, value] of choices)
    if (!recording.options.some((o) => o.name === name && o.values.includes(value)))
      throw new Error(`The animation has no choice "${name}=${value}".`);
  const run = runWith(recording, choices);
  if (!run) throw new Error("The animation has no run with these choices.");
  if (!Number.isInteger(step) || step < 0 || step > run.steps.length)
    throw new Error(`The animation has the steps 1 to ${run.steps.length}, and 0 before them.`);
  const result = source === undefined ? undefined : await compileInTheme(source, theme);
  if (result && !result.scene) throw new Error("The diagram does not compile.");
  const paint = (await picturePaintsOnce())[theme];
  const { body } = lucideIcons();
  const start = result?.scene && { ...result, scene: result.scene };
  const { colors } = await colorCode(recording, highlightCodeLines);
  const svg = stillPicture(recording, run, step, start, body, colors, paint, theme);
  return encodePicture({ svg, width: recording.width, height: recording.height }, format, width);
}
