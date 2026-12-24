/** What `zoom` shows of an animation's stage. How large the figure is, is only known after all runs. */
import type { Bounds } from "../../figure/curve.ts";
import { type Change, type Recording, stateAfter, type View } from "../../figure/recording.ts";
import { StagePicture } from "../../figure/stage-picture.ts";
import type { Finding } from "./animation-checks.ts";

/** The closest that a zoom comes. */
const CLOSEST = 2.5;
/** Around what a zoom shows. */
const MARGIN = 24;

/** What a run records for the whole figure. */
export const WHOLE: View = [0, 0, 0, 0];

/** What a run records for the part of the stage at `bounds`. */
export const viewOf = ({ x1, y1, x2, y2 }: Bounds): View => [
  Math.round(x1 - MARGIN),
  Math.round(y1 - MARGIN),
  Math.round(x2 - x1 + 2 * MARGIN),
  Math.round(y2 - y1 + 2 * MARGIN),
];

/** Gives every view in `recording` the shape of the figure, and a place inside it. */
export function fitViews(recording: Recording): void {
  const { left, top, width, height } = recording;
  const fitted = ([x, y, w, h]: View): View => {
    if (!w) return [left, top, width, height];
    const scale = Math.max(1 / CLOSEST, Math.min(1, Math.max(w / width, h / height)));
    const [ownW, ownH] = [width * scale, height * scale];
    const inside = (from: number, size: number, own: number, first: number, all: number) =>
      Math.round(Math.max(first, Math.min(first + all - own, from + (size - own) / 2)) * 100) / 100;
    return [
      inside(x, w, ownW, left, width),
      inside(y, h, ownH, top, height),
      Math.round(ownW * 100) / 100,
      Math.round(ownH * 100) / 100,
    ];
  };
  for (const { changes } of Object.values(recording.steps))
    for (const change of changes)
      if ("view" in change) {
        change.view = fitted(change.view);
        change.from = fitted(change.from);
      }
}

/** Whether a reader should see `change` happen. */
const isSeen = (change: Change) =>
  !("view" in change || "dim" in change || ("opacity" in change && !change.opacity));

/** What the steps of run `index` change outside of what the figure shows after them. */
export function outOfView(recording: Recording, index: number): Finding[] {
  const run = recording.runs[index];
  const findings = new Map<string, Finding>();
  for (const [i, key] of (run?.steps ?? []).entries()) {
    if (!run) break;
    const state = stateAfter(recording, run, i + 1);
    const { view } = state.looks.get("") ?? {};
    if (!view) continue;
    const [x, y, w, h] = view;
    const picture = new StagePicture(recording, state);
    const changed = (recording.steps[key]?.changes ?? []).filter(isSeen).flatMap(({ ids }) => ids);
    for (const id of new Set(changed)) {
      if (state.looks.get(id)?.hidden) continue;
      const { x1, y1, x2, y2 } = picture.geometry.bounds(picture.placed(id));
      if (x2 > x && x1 < x + w && y2 > y && y1 < y + h) continue;
      const known = findings.get(id);
      if (known) known.stills.push(i + 1);
      else
        findings.set(id, {
          key: `view ${id}`,
          problem: `"${id}" changes where the zoom does not show it`,
          advice: `Name it in \`zoom()\` too, or call \`zoom()\` without anything first.`,
          stills: [i + 1],
        });
    }
  }
  return [...findings.values()];
}
