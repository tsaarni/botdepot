/**
 * `pnpm diagram <source.json> [-o out.png] [--theme dark|auto]`: compile a JSON diagram with
 * the compiler in `src/diagram-next/`, print its diagnostics, and optionally save the picture.
 * `auto` writes an SVG that follows the viewer's light or dark mode. Charts read data files
 * relative to the source.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { compileNextPicture } from "../src/server/documents/diagram-picture.ts";
import { pictureFormatOf } from "../src/server/documents/picture-file.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { out: { type: "string", short: "o" }, theme: { type: "string", default: "light" } },
});
const [source] = positionals;
const theme = values.theme;
const format = values.out ? pictureFormatOf(values.out) : "svg";
if (!source || (theme !== "light" && theme !== "dark" && theme !== "auto") || !format) {
  console.error("Usage: pnpm diagram <source.json> [-o out.png|out.svg] [--theme light|dark|auto]");
  process.exit(2);
}
const readData = async (ref: string) =>
  ref.startsWith("artifact:")
    ? { error: "is an artifact, which only a session has." }
    : { text: readFileSync(path.resolve(path.dirname(source), ref), "utf8") };
const { result, file } = await compileNextPicture(
  readFileSync(source, "utf8"),
  theme,
  format,
  undefined,
  readData,
);
for (const d of result.diagnostics) console.log(`${d.severity} ${d.code}: ${d.message}`);
if (values.out && file) {
  writeFileSync(values.out, file.data);
  console.log(`Saved ${path.resolve(values.out)}: ${file.width} × ${file.height} px.`);
}
if (!result.ok) process.exit(1);
