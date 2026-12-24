/** Types of `subset-font` for what the export uses; `@types/subset-font` lacks `keepFeatures`. */
declare module "subset-font" {
  export default function subsetFont(
    font: Buffer,
    text: string,
    options?: {
      targetFormat?: "woff2" | "woff" | "truetype";
      /** Limits an axis to a range, or fixes it at a value. Fails on an axis the font lacks. */
      variationAxes?: Record<string, number | { min: number; max: number }>;
      /** The OpenType features to keep; all by default. */
      keepFeatures?: string[];
    },
  ): Promise<Buffer>;
}
