/** Draws a diagram, or a step of an animation, as BotDepot does. */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Playable } from "../src/figure/recording.ts";
import { animationStill } from "../src/server/documents/animation-picture.ts";
import { compileFigure } from "../src/server/documents/artifacts.ts";
import { compileNextPicture } from "../src/server/documents/diagram-picture.ts";
import { parseFigureContent } from "../src/server/documents/figure-source.ts";
import { stepTextTree } from "../src/server/documents/markdown.ts";
import { pictureFormatOf } from "../src/server/documents/picture-file.ts";
import { save } from "./save.ts";

export interface DiagramOptions {
  /** Where to save the picture, a `.png` or `.svg`: from `.cache/lab/`, unless it is absolute. */
  path?: string;
  /** `auto` makes an SVG that follows the light or dark mode of its reader. Not for animations. */
  theme?: "light" | "dark" | "auto";
  /** Of an animation: draws it after this step. 0 is before the first. */
  step?: number;
  /** Of an animation: the value of each option that the reader can choose. */
  choose?: Record<string, string>;
}

/**
 * Compiles `source`, prints what the compiler finds, and saves the picture. The source is the
 * diagram as an object, the path of a JSON file, or `file.mdx#id` for a figure in a document.
 * Returns whether it compiled.
 */
export async function diagram(
  source: object | string,
  { path: out, theme = "light", step = 0, choose = {} }: DiagramOptions = {},
): Promise<boolean> {
  const format = out === undefined ? "svg" : pictureFormatOf(out);
  if (!format) throw new Error(`diagram: ${out} is neither .png nor .svg`);
  const [file, id] = typeof source === "string" ? source.split("#") : [];
  const text = file === undefined ? JSON.stringify(source) : readFileSync(file, "utf8");
  // Charts name their data files from where the source is.
  const readData = async (ref: string) =>
    ref.startsWith("artifact:")
      ? { error: "is an artifact, which only a session has." }
      : { text: readFileSync(path.resolve(path.dirname(file ?? "."), ref), "utf8") };
  const figure =
    id === undefined ? { source: { json: text }, diagnostics: [] } : figureIn(text, id);
  const { json, js } = figure.source as { json?: string; js?: string };

  if (js === undefined) {
    const { result, file: picture } = await compileNextPicture(
      json ?? "",
      theme as "light",
      format,
      undefined,
      readData,
    );
    for (const d of result.diagnostics) console.log(`${d.severity} ${d.code}: ${d.message}`);
    if (out !== undefined && picture) save(out, picture.data);
    return result.ok;
  }

  const { ok, animation, diagnostics } = await compileFigure(figure, stepTextTree, { readData });
  for (const d of diagnostics) console.log(`${d.severity} ${d.code}: ${d.message}`);
  if (animation) {
    if (theme === "auto") throw new Error("diagram: a step of an animation is light or dark");
    const { recording } = animation.playable as Playable;
    const steps = recording.runs.map((run) => run.steps.length).join(", ");
    console.log(`${recording.runs.length} runs with ${steps} steps.`);
    const picture = await animationStill(recording, json, {
      step,
      choices: new Map(Object.entries(choose)),
      theme,
      format: format as "svg",
    });
    if (out !== undefined) save(out, picture.data);
  }
  return ok;
}

/** The code blocks of the figure `id` in a document. */
function figureIn(document: string, id: string) {
  for (const [, tag = "", content = ""] of document.matchAll(
    /<Diagram\b([^>]*)>([\s\S]*?)<\/Diagram>/g,
  ))
    if (/\bid="([^"]*)"/.exec(tag)?.[1] === id) return parseFigureContent(content);
  throw new Error(`diagram: the document has no figure "${id}"`);
}
