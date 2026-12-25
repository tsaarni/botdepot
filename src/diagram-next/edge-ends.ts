/**
 * What an edge can end at: a shape, or the border of a drawn group. A group can be far larger than
 * what is beside it, so a line goes to the part of the group that faces the other end, instead of
 * to its middle, and stays clear of its title chip.
 */
import { center, chipRect, inflate } from "./geom.ts";
import { attach, clip } from "./shapes.ts";
import type { Frame, Rect, Scene, Shape, Vec } from "./types.ts";

/** A shape, or a drawn group as a box with nothing in it. */
export interface End extends Shape {
  /** Set for a group: where no edge of the group may run, when it has a title chip. */
  group?: { chip?: Rect };
}

/** The room between a group's title chip and the edges of the group. */
const chipRoom = 6;

/** Every shape and drawn frame of the scene by id. */
export function endsOf(scene: Scene): Map<string, End> {
  return new Map([
    ...scene.frames.map((f) => [f.id, frameEnd(f)] as const),
    ...scene.shapes.map((s) => [s.id, s] as const),
  ]);
}

function frameEnd(f: Frame): End {
  const chip = chipRect(f);
  return {
    id: f.id,
    kind: "box",
    rect: f.rect,
    lines: [],
    group: { ...(chip && { chip: inflate(chip, chipRoom) }) },
  };
}

/** Whether the group `id` holds `other`, which can be a member of a record in it. */
export const holds = (scene: Scene, id: string, other: string) =>
  !!scene.groups[id]?.some((held) => held === other || held === other.split(".")[0]);

/**
 * The stretches of x, each from its low to its high end, where an upright line can meet both `a`
 * and `b`: all they share, then the part of it beside the title chips. None when they share none.
 */
export function sharedX(a: End, b: End): Array<[number, number]> {
  const [lo, hi] = shared(a.rect.x, a.rect.w, b.rect.x, b.rect.w);
  const past = Math.max(lo, ...[a, b].flatMap(({ group }) => (group?.chip ? chipEnd(group) : [])));
  const all: Array<[number, number]> = [
    [lo, hi],
    [past, hi],
  ];
  return all.filter(([from, to], i) => to > from && (i === 0 || past > lo));
}

const chipEnd = ({ chip }: { chip?: Rect }) => (chip ? [chip.x + chip.w] : []);

function shared(a: number, aSize: number, b: number, bSize: number): [number, number] {
  return [Math.max(a, b), Math.min(a + aSize, b + bSize)];
}

/**
 * The straight lines from `a` to `b`, the preferred first. Between shapes there is one, which runs
 * between their centers but keeps its ends away from corners. At a group, a line runs level or upright when the two face each other.
 */
export function straightLines(a: End, b: End): Array<[Vec, Vec]> {
  const line = (p: Vec, q: Vec): [Vec, Vec] => [clip(a, q, p), clip(b, p, q)];
  const [ca, cb] = [center(a.rect), center(b.rect)];
  if (!a.group && !b.group) {
    const [p, q] = [onSide(a, cb), onSide(b, ca)];
    // A slanted or round outline lies inside the rectangle's side.
    return [[p ? attach(a, p, q ?? cb) : clip(a, cb), q ? attach(b, q, p ?? ca) : clip(b, ca)]];
  }
  const y = facing(shared(a.rect.y, a.rect.h, b.rect.y, b.rect.h), a.group ? cb.y : ca.y);
  if (y !== undefined) return [line({ x: ca.x, y }, { x: cb.x, y })];
  const lines = sharedX(a, b).flatMap((stretch, i): Array<[Vec, Vec]> => {
    // Beside a title, the middle of the free stretch keeps the most room, also for a curve.
    const x = i ? (stretch[0] + stretch[1]) / 2 : facing(stretch, a.group ? cb.x : ca.x);
    return x === undefined ? [] : [line({ x, y: ca.y }, { x, y: cb.y })];
  });
  return lines.length ? lines : [line(ca, cb)];
}

/** The most that a line's end is kept from a corner; less on a side shorter than four times this. */
const sideRoom = 32;

/**
 * Where a line from the center of `s` to `to` leaves the rectangle of `s`, moved along that side to
 * its middle half, or further out on a long side. Undefined for a dot, which has no sides, and for a
 * decision, whose corners are the middles of its rectangle's sides.
 */
function onSide({ kind, rect }: End, to: Vec): Vec | undefined {
  if (["start", "end", "event", "decision"].includes(kind)) return undefined;
  const c = center(rect);
  const [dx, dy] = [to.x - c.x, to.y - c.y];
  const within = (v: number, size: number) => {
    const most = size / 2 - Math.min(size / 4, sideRoom);
    return Math.max(-most, Math.min(most, v));
  };
  if (Math.abs(dx) * rect.h > Math.abs(dy) * rect.w) {
    const half = (Math.sign(dx) * rect.w) / 2;
    return { x: c.x + half, y: c.y + within((dy / dx) * half, rect.h) };
  }
  if (!dy) return undefined;
  const half = (Math.sign(dy) * rect.h) / 2;
  return { x: c.x + within((dx / dy) * half, rect.w), y: c.y + half };
}

/** An end closer than this to a corner looks misplaced on a side that has room. */
export const cornerRoom = 12;

/** Where on a shared stretch a line runs: at `middle` of one end, or else in the stretch's middle. */
function facing([lo, hi]: [number, number], middle: number): number | undefined {
  if (hi <= lo) return undefined;
  return middle >= lo + cornerRoom && middle <= hi - cornerRoom ? middle : (lo + hi) / 2;
}
