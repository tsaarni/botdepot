/**
 * `pnpm diagram <source> [-o out.png] [--theme dark|auto]`: compile a figure, print its diagnostics,
 * and optionally save the picture. The source is a file with a JSON diagram, or `file.mdx#id` for a
 * figure in a document. `--step 2` draws an animation after its second step, and
 * `--choose "Option=Value"` picks a choice. `auto` writes an SVG that follows the viewer's light or
 * dark mode. Charts read data files relative to the source.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import type { Playable } from "../src/figure/recording.ts";
import { animationStill } from "../src/server/documents/animation-picture.ts";
import { compileFigure } from "../src/server/documents/artifacts.ts";
import { compileNextPicture } from "../src/server/documents/diagram-picture.ts";
import { parseFigureContent } from "../src/server/documents/figure-source.ts";
import { stepTextTree } from "../src/server/documents/markdown.ts";
import { type PictureFile, pictureFormatOf } from "../src/server/documents/picture-file.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string", short: "o" },
    theme: { type: "string", default: "light" },
    step: { type: "string", default: "0" },
    choose: { type: "string", multiple: true, default: [] },
  },
});
const [source = ""] = positionals;
const theme = values.theme;
const format = values.out ? pictureFormatOf(values.out) : "svg";
const fail = (message: string): never => {
  console.error(message);
  process.exit(2);
};
if (!source || (theme !== "light" && theme !== "dark" && theme !== "auto") || !format)
  fail(
    'Usage: pnpm diagram <source.json | document.mdx#id> [-o out.png|out.svg] [--theme light|dark|auto] [--step <n>] [--choose "Option=Value"]...',
  );

const [file = "", id] = source.split("#");
const text = readFileSync(file, "utf8");
const readData = async (ref: string) =>
  ref.startsWith("artifact:")
    ? { error: "is an artifact, which only a session has." }
    : { text: readFileSync(path.resolve(path.dirname(file), ref), "utf8") };

/** The code blocks of the figure `id` in the document. */
function figureIn(document: string) {
  for (const [, tag = "", content = ""] of document.matchAll(
    /<Diagram\b([^>]*)>([\s\S]*?)<\/Diagram>/g,
  ))
    if (/\bid="([^"]*)"/.exec(tag)?.[1] === id) return parseFigureContent(content);
  return fail(`${file} has no diagram "${id}".`);
}

const figure = id === undefined ? { source: { json: text }, diagnostics: [] } : figureIn(text);
const { json, js } = figure.source as { json?: string; js?: string };
let picture: PictureFile | undefined;
let isOk: boolean;
if (js === undefined) {
  const { result, file: drawn } = await compileNextPicture(
    json ?? "",
    theme as "light",
    format,
    undefined,
    readData,
  );
  for (const d of result.diagnostics) console.log(`${d.severity} ${d.code}: ${d.message}`);
  picture = drawn;
  isOk = result.ok;
} else {
  const { ok, animation, diagnostics } = await compileFigure(figure, stepTextTree, { readData });
  for (const d of diagnostics) console.log(`${d.severity} ${d.code}: ${d.message}`);
  isOk = ok;
  if (animation) {
    if (theme === "auto") fail("A step of an animation is light or dark.");
    const choices = values.choose.map((choice) => {
      const at = choice.indexOf("=");
      return [choice.slice(0, at), choice.slice(at + 1)] as const;
    });
    const { recording } = animation.playable as Playable;
    const steps = recording.runs.map((run) => run.steps.length).join(", ");
    console.log(`${recording.runs.length} runs with ${steps} steps.`);
    picture = await animationStill(recording, json, {
      step: Number(values.step),
      choices: new Map(choices),
      theme: theme as "light",
      format: format as "svg",
    }).catch((err: Error) => fail(err.message));
  }
}
if (values.out && picture) {
  writeFileSync(values.out, picture.data);
  console.log(`Saved ${path.resolve(values.out)}: ${picture.width} × ${picture.height} px.`);
}
if (!isOk) process.exit(1);
