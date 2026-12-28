/** The pictures of a case for the judge: the whole diagram, and enlarged parts of it. */
import { Resvg } from "@resvg/resvg-js";
import { compileNextPicture } from "../../../src/server/documents/diagram-picture.ts";
import { encodePicture } from "../../../src/server/documents/picture-file.ts";
import type { Case } from "../shared/define-eval.ts";

/** The most that a close-up shows, and how much of it the next one repeats, in its pixels. */
const CLOSE_UP = { width: 1400, height: 1100, overlap: 160 };
/** Pixels per unit of the diagram in a close-up, twice those of the whole picture. */
const CLOSE_UP_SCALE = 4;

/** Where the close-ups along a side of `size` pixels start and end. */
function cuts(size: number, most: number): Array<[from: number, to: number]> {
  const { overlap } = CLOSE_UP;
  const count = Math.max(1, Math.ceil((size - overlap) / (most - overlap)));
  const length = Math.floor((size + (count - 1) * overlap) / count);
  return Array.from({ length: count }, (_, i) => {
    const from = i * (length - overlap);
    return [from, i === count - 1 ? size : from + length];
  });
}

/** Enlarged parts of a picture that together show all of it, in reading order. */
function closeUpsOf(svg: string, { width, height }: { width: number; height: number }) {
  return cuts(height * CLOSE_UP_SCALE, CLOSE_UP.height).flatMap(([top, bottom]) =>
    cuts(width * CLOSE_UP_SCALE, CLOSE_UP.width).map(([left, right]) =>
      new Resvg(svg, {
        fitTo: { mode: "zoom", value: CLOSE_UP_SCALE },
        crop: { left, top, right, bottom },
        font: { loadSystemFonts: false },
      })
        .render()
        .asPng(),
    ),
  );
}

/** Compiles and draws a case, with close-ups on request. Fails when it does not compile, since every case must. */
export async function draw({ id, text }: Case, withCloseUps: boolean) {
  const { result, file } = await compileNextPicture(text, "light", "svg");
  if (!result.scene || !file) throw new Error(`The case "${id}" does not compile.`);
  const svg = new TextDecoder().decode(file.data);
  const size = { width: file.width, height: file.height };
  return {
    scene: result.scene,
    diagnostics: result.diagnostics,
    whole: encodePicture({ svg, ...size }, "png").data,
    closeUps: withCloseUps ? closeUpsOf(svg, size) : [],
  };
}
