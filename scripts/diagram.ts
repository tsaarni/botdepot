/**
 * `pnpm diagram`: compile a diagram source file with the compiler in `src/`, print its
 * diagnostics, and optionally save the picture. For debugging the compiler without a server.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import type { CompiledDiagram } from "../src/diagram/drawing.ts";
import { withDiagramSandbox } from "../src/server/diagram-sandbox.ts";
import { diagramPictureFile } from "../src/server/picture.ts";
import { pictureFormatOf, pictureWidth } from "../src/server/picture-file.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string", short: "o" },
    theme: { type: "string", default: "light" },
    width: { type: "string" },
  },
});
const [source] = positionals;
const theme = values.theme;
const format = values.out ? pictureFormatOf(values.out) : undefined;
const width = values.width === undefined ? undefined : Number(values.width);
if (
  !source ||
  positionals.length > 1 ||
  (theme !== "light" && theme !== "dark") ||
  (values.out && !format) ||
  (width !== undefined &&
    !(Number.isInteger(width) && width >= pictureWidth.min && width <= pictureWidth.max))
) {
  console.error(
    "Usage: pnpm diagram <source.js> [options]\n" +
      "  <source.js>        a draw function, (d) => { ... }, as an agent submits it\n" +
      "  -o, --out FILE     save the picture; .png or .svg picks the format\n" +
      "  --theme THEME      light (default) or dark\n" +
      `  --width PX         picture width, ${pictureWidth.min}-${pictureWidth.max} (default: natural size, twice it for PNG)`,
  );
  process.exit(2);
}

const result = await withDiagramSandbox((draw) => draw(readFileSync(source, "utf8")));
for (const d of result.diagnostics) console.log(`${d.severity} ${d.code}: ${d.message}`);
if (!result.ok) process.exit(1);
if (values.out && format) {
  const file = await diagramPictureFile(result.compiled as CompiledDiagram, theme, format, width);
  writeFileSync(values.out, file.data);
  console.log(`Saved ${path.resolve(values.out)}: ${file.width} × ${file.height} px.`);
}
