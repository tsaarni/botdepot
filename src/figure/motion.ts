/** How the things on an animation's stage look at one moment of a step. */
import { distance, type Vec } from "./curve.ts";
import {
  applyChange,
  type Change,
  type Ease,
  type Item,
  type Look,
  type Point,
  type Properties,
  plain,
  type RecordedRun,
  type RecordedStep,
  type Recording,
  type StageState,
  stateAfter,
  type View,
} from "./recording.ts";

/** A look between two others. What is absent is as in a still picture. */
export interface Moment extends Look {
  /** From 0 to 1, while it fades in or out. */
  opacity?: number;
  /** The opacity of its label, which fades out before the next one fades in. */
  labelOpacity?: number;
  /** Its size as a share of what it is otherwise, while it pulses. */
  pulse?: number;
  /** How far it is right of its place. */
  shift?: number;
  /** An edge goes straight between its ends, instead of on its way. */
  straight?: boolean;
  /** The opacity of an edge that changes between the two. */
  lineOpacity?: number;
}

const power = (exponent: number) => ({
  in: (p: number) => p ** exponent,
  out: (p: number) => 1 - (1 - p) ** exponent,
  inOut: (p: number) => (p < 0.5 ? (2 * p) ** exponent / 2 : 1 - (2 * (1 - p)) ** exponent / 2),
});

function bounce(p: number): number {
  const [strength, part] = [7.5625, 1 / 2.75];
  if (p < part) return strength * p * p;
  const [middle, height] =
    p < 2 * part ? [1.5, 0.75] : p < 2.5 * part ? [2.25, 0.9375] : [2.625, 0.984375];
  return strength * (p - middle * part) ** 2 + height;
}

/** The share of a movement that is done when the share `p` of its time has passed. */
export function eased(ease: Ease, p: number): number {
  if (ease === "none") return p;
  if (ease === "bounce.out") return bounce(p);
  const [name, kind] = ease.split(".") as [string, "in" | "out" | "inOut"];
  return power(Number(name.at(-1)) + 1)[kind](p);
}

/** `path` up to the share `share` of its length. */
export function firstPart(path: readonly Point[], share: number): Point[] {
  const points = path.map(([x, y]): Vec => ({ x, y }));
  const lengths = points.slice(1).map((p, i) => distance(points[i] as Vec, p));
  let left = lengths.reduce((sum, length) => sum + length, 0) * share;
  for (const [i, length] of lengths.entries()) {
    if (left <= length || i === lengths.length - 1) {
      const [a, b, part] = [points[i] as Vec, points[i + 1] as Vec, length ? left / length : 1];
      return [...path.slice(0, i + 1), [a.x + (b.x - a.x) * part, a.y + (b.y - a.y) * part]];
    }
    left -= length;
  }
  return [...path];
}

const mixed = (from: number, to: number, share: number) => from + (to - from) * share;

/** Where a shake is after each seventh of its time. */
const SHAKE = [0, 0, -6, 6, -4, 2, 0];
/** The share of a label's change in which the old one fades out. */
const LABEL_OUT = 0.4;

/** The look of `look` when the share `p` of the time of `change` has passed. */
function during(change: Change, look: Moment, item: Item | undefined, p: number): Moment {
  const ease = eased(change.ease ?? "power1.out", p);
  if ("opacity" in change) {
    const from = look.opacity ?? (look.hidden ? 0 : 1);
    const { hidden: _, ...shown } = look;
    return { ...shown, opacity: mixed(from, change.opacity, ease) };
  }
  if ("path" in change) return { ...look, center: firstPart(change.path, ease).at(-1) as Point };
  if ("label" in change) {
    const { counts } = change;
    if (counts) {
      const text = counts[Math.floor(p * counts.length)] as string;
      return { ...look, label: { text, ...(change.size && { size: change.size }) } };
    }
    const isOld = p < LABEL_OUT;
    const hasOld = look.label !== undefined || (item !== undefined && "label" in item);
    if (isOld && hasOld) return { ...look, labelOpacity: 1 - p / LABEL_OUT };
    return {
      ...look,
      label: { text: change.label, ...(change.size && { size: change.size }) },
      labelOpacity: Math.max(0, (p - LABEL_OUT) / (1 - LABEL_OUT)),
    };
  }
  if ("route" in change) {
    const passed = p * change.for;
    const left = change.for - passed;
    // One way fades out, and then the other fades in.
    const fade = (share: number) => Math.abs(1 - 2 * share);
    if (passed < change.out) {
      const share = passed / change.out;
      return { ...look, straight: share >= 0.5, lineOpacity: fade(share) };
    }
    if (left >= change.in) return { ...look, straight: true };
    const share = 1 - left / change.in;
    if (share < 0.5) return { ...look, straight: true, lineOpacity: fade(share) };
    const { route, labelAt } = change;
    return { ...look, way: { route, ...(labelAt && { labelAt }) }, lineOpacity: fade(share) };
  }
  if ("draw" in change)
    return {
      ...look,
      drawn: ease * change.draw,
      // The label of an edge fades in with the edge.
      ...(item && { labelOpacity: Math.max(0, (p - 0.5) * 2) }),
    };
  if ("to" in change) {
    const next = { ...look };
    for (const [key, to] of Object.entries(change.to) as [keyof Properties, number][])
      next[key] = mixed(look[key] ?? plain[key], to, ease);
    return next;
  }
  if ("view" in change)
    return {
      ...look,
      view: change.from.map((from, i) => mixed(from, change.view[i] as number, ease)) as View,
    };
  if ("effect" in change) {
    if (change.effect === "pulse") return { ...look, pulse: 1 + Math.sin(Math.PI * p) / 10 };
    const place = p * (SHAKE.length - 1);
    const [a = 0, b = 0] = SHAKE.slice(Math.floor(place));
    return { ...look, shift: mixed(a, b, place % 1) };
  }
  return look;
}

/**
 * The stage `time` seconds into `step`, which starts from `before`: as `stateAfter` once the step
 * is over. A tone or an outline changes at once; what draws the stage fades between two.
 */
export function momentsAt(
  before: StageState,
  step: RecordedStep,
  time: number,
): { items: Item[]; looks: Map<string, Moment> } {
  const items = [...before.items, ...step.items];
  const looks = new Map<string, Moment>(before.looks);
  for (const item of step.items) looks.set(item.id, item.hidden ? { hidden: true } : {});
  // As `stateAfter` orders them, so what ends last wins there and here.
  const changes = [...step.changes].sort((a, b) => a.at + a.for - (b.at + b.for));
  for (const change of changes) {
    if (time < change.at) continue;
    if (time >= change.at + change.for || "tone" in change || "dim" in change) {
      applyChange(looks, change);
      continue;
    }
    const p = (time - change.at) / change.for;
    for (const id of change.ids) {
      const item =
        "label" in change || "draw" in change ? items.find((one) => one.id === id) : undefined;
      looks.set(id, during(change, looks.get(id) ?? {}, item, p));
    }
  }
  return { items, looks };
}

/** When step `count` of `run` ends, in seconds from the first picture. */
export function endOf(recording: Recording, run: RecordedRun, count: number): number {
  return run.steps
    .slice(0, count)
    .reduce((sum, key) => sum + (recording.steps[key]?.duration ?? 0), 0);
}

/** The stage `time` seconds after the first picture of `run`, as if its steps played without a stop. */
export function stageAt(
  recording: Recording,
  run: RecordedRun,
  time: number,
): { items: Item[]; looks: Map<string, Moment> } {
  let start = 0;
  for (const [i, key] of run.steps.entries()) {
    const step = recording.steps[key] as RecordedStep;
    if (time <= start) return stateAfter(recording, run, i);
    if (time < start + step.duration)
      return momentsAt(stateAfter(recording, run, i), step, time - start);
    start += step.duration;
  }
  return stateAfter(recording, run, run.steps.length);
}
