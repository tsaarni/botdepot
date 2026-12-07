/**
 * A picture as a file: SVG as written, or PNG drawn by resvg at two pixels per unit, so that small
 * text stays legible to a model.
 */
import { Resvg } from "@resvg/resvg-js";
import type { Picture } from "../figure/picture.ts";

/** A picture file's format. */
export type PictureFormat = "svg" | "png";

/** A picture's file: its bytes, content type, and size in whole pixels. */
export interface PictureFile {
  data: Uint8Array;
  type: "image/svg+xml" | "image/png";
  width: number;
  height: number;
}

/** The formats a picture can be saved in. */
export const pictureFormats: readonly PictureFormat[] = ["png", "svg"];

/** The widths in pixels a caller may ask a picture for. */
export const pictureWidth = { min: 16, max: 4096 } as const;

/** PNG pixels per drawing unit when no width is asked for. */
export const pngScale = 2;

/** The format a file name asks for by its extension, in any case, or undefined. */
export function pictureFormatOf(fileName: string): PictureFormat | undefined {
  const extension = /\.(svg|png)$/i.exec(fileName)?.[1]?.toLowerCase();
  return extension as PictureFormat | undefined;
}

/** An SVG's opening tag with its width and height set, so it shows at that size. */
function sized(svg: string, width: number, height: number): string {
  return svg.replace(/^<svg\b[^>]*>/, (tag) =>
    tag
      .replace(/ width="[^"]*"/, ` width="${width}"`)
      .replace(/ height="[^"]*"/, ` height="${height}"`),
  );
}

/**
 * A picture as an SVG or PNG file, `width` pixels wide with the height in proportion. Without a
 * width, an SVG has the picture's size and a PNG twice it. Its text must be outlines.
 */
export function encodePicture(
  picture: Picture,
  format: PictureFormat,
  width?: number,
): PictureFile {
  if (format === "svg") {
    const w = width ?? Math.round(picture.width);
    const h = width
      ? Math.max(1, Math.round((width * picture.height) / Math.max(picture.width, 1)))
      : Math.round(picture.height);
    return {
      data: new TextEncoder().encode(width ? sized(picture.svg, w, h) : picture.svg),
      type: "image/svg+xml",
      width: w,
      height: h,
    };
  }
  const rendered = new Resvg(picture.svg, {
    fitTo: width ? { mode: "width", value: width } : { mode: "zoom", value: pngScale },
    font: { loadSystemFonts: false },
  }).render();
  return {
    data: rendered.asPng(),
    type: "image/png",
    width: rendered.width,
    height: rendered.height,
  };
}
