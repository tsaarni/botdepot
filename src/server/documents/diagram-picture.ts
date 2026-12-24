/** Diagram pictures as SVG or PNG files in the light or dark theme, for agents to save in a workspace. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type CompileResult, compileNext } from "../../diagram-next/compile.ts";
import { loadData, type ReadData } from "../../diagram-next/data.ts";
import type { Paint } from "../../diagram-next/style.ts";
import { isSvgDiagram } from "../../diagram-next/svg-diagram.ts";
import { Typesetter } from "../../diagram-next/text.ts";
import type { ArtifactEntry } from "../../protocol/ws-ui.ts";
import { fontMeasure, textGlyphs } from "./font-measure.ts";
import { lucideIcons } from "./lucide-icons.ts";
import { encodePicture, type PictureFile, type PictureFormat } from "./picture-file.ts";
import { loadThemes, type PictureTheme, picturePaints } from "./theme-values.ts";

/** File name of the paints the server build writes beside `dist/server.js`. */
export const PICTURE_PAINTS_FILE = "picture-paints.json";

/** Uses `path.join`, since Vite would inline a `new URL(..., import.meta.url)` asset. */
const here = path.dirname(fileURLToPath(import.meta.url));

let paints: Promise<Record<PictureTheme, Paint>> | undefined;

/**
 * Each theme's diagram paint: from the JSON the server build wrote, or else from the theme file in
 * `src/` (dev and tests). A failed load is retried on the next call.
 */
export function picturePaintsOnce(): Promise<Record<PictureTheme, Paint>> {
  paints ??= loadPaints().catch((err) => {
    paints = undefined;
    throw err;
  });
  return paints;
}

async function loadPaints(): Promise<Record<PictureTheme, Paint>> {
  const built = path.join(here, PICTURE_PAINTS_FILE);
  if (existsSync(built)) return JSON.parse(readFileSync(built, "utf8"));
  return picturePaints(await loadThemes(path.join(here, "../../web/base/style/theme.stylex.ts")));
}

/**
 * A diagram artifact as a file: before any step, `width` pixels wide with the height in
 * proportion, or at its natural size (SVG) or twice it (PNG). Compiles the JSON diagram's source
 * again in `theme`, its charts reading their data through `readData`. Throws when the entry is
 * not a JSON diagram or no longer compiles.
 */
export async function diagramPictureFile(
  entry: Pick<ArtifactEntry, "compiled" | "source">,
  theme: PictureTheme,
  format: PictureFormat,
  width?: number,
  readData?: ReadData,
): Promise<PictureFile> {
  if (!isSvgDiagram(entry.compiled)) throw new Error("The artifact is not a JSON diagram.");
  const { file } = await compileNextPicture(entry.source ?? "", theme, format, width, readData);
  if (!file) throw new Error("The diagram no longer compiles.");
  return file;
}

/**
 * Compile a JSON diagram source (`src/diagram-next/`) with text as glyph outlines in `theme`.
 * `auto` paints light, with the dark theme for viewers in dark mode. Charts read their data
 * through `readData`.
 */
export async function compileInTheme(
  source: string,
  theme: PictureTheme | "auto",
  readData?: ReadData,
): Promise<CompileResult> {
  const { measure } = fontMeasure();
  const ts = new Typesetter(measure);
  const paints = await picturePaintsOnce();
  return compileNext(
    source,
    {
      measure,
      icons: lucideIcons(),
      ...(readData && { data: await loadData(source, readData) }),
    },
    {
      paint: paints[theme === "auto" ? "light" : theme],
      ...(theme === "auto" && { darkPaint: paints.dark }),
      glyphs: { place: textGlyphs, width: (line) => ts.width(line.text, line) },
    },
  );
}

/**
 * `compileInTheme`, with the picture encoded when it compiled. A PNG has one theme, so for `auto` it
 * is light.
 */
export async function compileNextPicture(
  source: string,
  theme: PictureTheme | "auto" = "light",
  format: PictureFormat = "png",
  width?: number,
  readData?: ReadData,
): Promise<{ result: CompileResult; file?: PictureFile }> {
  const result = await compileInTheme(source, theme, readData);
  if (!result.svg) return { result };
  const file = encodePicture(
    { svg: result.svg, width: result.width, height: result.height },
    format,
    width,
  );
  return { result, file };
}
