/** Diagram pictures as SVG or PNG files in the light or dark theme, for agents to save in a workspace. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CompiledDiagram } from "../diagram/drawing.ts";
import type { Paint } from "../diagram/paint.ts";
import { pictureOf } from "../diagram/picture.ts";
import { fontMeasure, textOutline } from "./font-measure.ts";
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
  return picturePaints(await loadThemes(path.join(here, "../web/style/theme.stylex.ts")));
}

/**
 * A compiled diagram as a file: before any step, without element ids, `width` pixels wide with the
 * height in proportion, or at its natural size (SVG) or twice it (PNG).
 */
export async function diagramPictureFile(
  diagram: CompiledDiagram,
  theme: PictureTheme,
  format: PictureFormat,
  width?: number,
): Promise<PictureFile> {
  const paint = (await picturePaintsOnce())[theme];
  const fonts = { measure: fontMeasure().measure, outline: textOutline };
  return encodePicture(pictureOf(diagram, { ids: false }, fonts, paint), format, width);
}
