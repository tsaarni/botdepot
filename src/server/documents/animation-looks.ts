/** The labels of what an animation's script adds, and the size of the things around them. */
import { fonts } from "../../diagram-next/style.ts";

export const looks = {
  box: { size: 14, weight: 600, family: fonts.sans, padding: 31, height: 39.3 },
  token: { size: 12, weight: 600, family: fonts.mono, padding: 23, height: 27 },
  text: { size: 13, weight: 400, family: fonts.sans, padding: 0, height: 18.9 },
  note: { size: 13, weight: 400, family: fonts.sans, padding: 24, height: 34 },
  /** As large as code elsewhere in the app. */
  code: { size: 12, weight: 400, family: fonts.mono, padding: 16, height: 18 },
  pointer: { size: 13, weight: 600, family: fonts.sans, padding: 0, height: 16 },
  /** Of a row, column, or grid. */
  title: { size: 13, weight: 600, family: fonts.sans, padding: 0, height: 18.9 },
};

/** Between the outline of a row, column, or grid and what is in it. */
export const FRAME_PADDING = 12;

/** The lines of a label are this far apart, as `lineShift` draws them. */
export const LINE_HEIGHT = 20.3;
