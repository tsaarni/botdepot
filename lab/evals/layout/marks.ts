/** Places that a note of the judge names, and the animation that rings them on the diagram. */
import type { Scene, Wire } from "../../../src/diagram-next/types.ts";
import type { Note } from "./judge.ts";

/** An element of the diagram, and the part of it that a note is about. */
export interface Place {
  id: string;
  /** `start`, `middle`, `end`, or `label` of a line; `whole` or a side of a shape or enclosure. */
  part: string;
}

/** The radius of a ring, in units of the diagram. */
const RADIUS = 15;
/** Where a ring for the middle of a line may be, as parts of its way, the best first. */
const MIDDLES = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8];

/** Point `t` of the way along a line. */
function pointOn({ points, curve }: Wire, t: number) {
  const [a, c, b] = points;
  if (curve && a && b && c) {
    const u = 1 - t;
    return {
      x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
      y: u * u * a.y + 2 * u * t * c.y + t * t * b.y,
    };
  }
  const legs = points.slice(1).map((to, i) => {
    const from = points[i] ?? to;
    return { from, to, length: Math.hypot(to.x - from.x, to.y - from.y) };
  });
  let left = legs.reduce((sum, { length }) => sum + length, 0) * t;
  for (const { from, to, length } of legs) {
    if (left <= length && length > 0) {
      const part = left / length;
      return { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part };
    }
    left -= length;
  }
  return points.at(-1) ?? { x: 0, y: 0 };
}

/** Where a ring in the middle of a line leaves its label readable. */
function clearMiddle(wire: Wire): number {
  const rect = wire.label?.rect;
  if (!rect) return 0.5;
  const isClear = (t: number) => {
    const { x, y } = pointOn(wire, t);
    const dx = Math.max(rect.x - x, 0, x - rect.x - rect.w);
    const dy = Math.max(rect.y - y, 0, y - rect.y - rect.h);
    return Math.hypot(dx, dy) > RADIUS;
  };
  return MIDDLES.find(isClear) ?? 0.5;
}

/**
 * The call that draws a mark, or nothing when the diagram has no such place. It names the element
 * instead of coordinates, so the mark stays right when the layout changes.
 */
function markOf(scene: Scene, { id, part }: Place): string | undefined {
  const name = JSON.stringify(id);
  const wire = scene.wires.find((one) => one.id === id);
  if (wire) {
    if (part === "start") return `ring(along(${name}, 0))`;
    if (part === "end") return `ring(along(${name}, 1))`;
    if (part === "middle") return `ring(along(${name}, ${clearMiddle(wire)}))`;
    if (part !== "label" || !wire.label) return undefined;
    const { x, y, w, h } = wire.label.rect;
    const middle = pointOn(wire, 0.5);
    const offset = [x + w / 2 - middle.x, y + h / 2 - middle.y, w / 2 + 9, h / 2 + 7];
    return `label(${name}, ${offset.map((one) => Math.round(one)).join(", ")})`;
  }
  const isKnown = [...scene.shapes, ...scene.frames].some((one) => one.id === id);
  if (!isKnown) return undefined;
  if (part === "whole") return `frame(${name})`;
  return ["top", "right", "bottom", "left"].includes(part) ? `side(${name}, "${part}")` : undefined;
}

const HELPERS = `const ring = ({ x, y }, rx = ${RADIUS}, ry = rx) =>
  shape(\`M\${x - rx} \${y} a\${rx} \${ry} 0 1 0 \${2 * rx} 0 a\${rx} \${ry} 0 1 0 \${-2 * rx} 0\`, { tone: "error" });
const label = (id, dx, dy, rx, ry) => {
  const { x, y } = along(id, 0.5);
  return ring({ x: x + dx, y: y + dy }, rx, ry);
};
const side = (id, part) => {
  const box = bounds(id);
  const { x, y } = center(id);
  return ring(part === "left" || part === "right" ? { x: box[part], y } : { x, y: box[part] });
};
const frame = (id) => {
  const { left, top, right, bottom } = bounds(id);
  return shape(\`M\${left - 6} \${top - 6} H\${right + 6} V\${bottom + 6} H\${left - 6} Z\`, { tone: "error" });
};
let marks = [];
const mark = (make) =>
  together(() => {
    if (marks.length) hide(marks);
    marks = make();
  });`;

/** The first two sentences, since a step has little room. */
const start = (text: string) =>
  text
    .split(/(?<=\.)\s+/)
    .slice(0, 2)
    .join(" ");

/** Steps that ring the places of each note, one note a step. Empty when none has a place. */
export function markScript(scene: Scene, notes: readonly Note[]): string {
  const steps = notes.flatMap(({ where, problem, at }) => {
    const marks = [...new Set(at.flatMap((place) => markOf(scene, place) ?? []))];
    if (!marks.length) return [];
    const text = JSON.stringify(`**${where}.** ${start(problem)}`);
    return [`step(${text}, () => {\n  mark(() => [${marks.join(", ")}]);\n});`];
  });
  return steps.length ? [HELPERS, ...steps].join("\n\n") : "";
}

/** The elements that a note can name, one a line, for the question to the judge. */
export function elementsOf(scene: Scene): string {
  const textOf = (id: string) =>
    scene.shapes
      .find((one) => one.id === id)
      ?.lines.map(({ text }) => text)
      .join(" ") || id;
  return [
    ...scene.shapes
      .filter(({ passive }) => !passive)
      .map(({ id }) => `- ${id}: the shape "${textOf(id)}"`),
    ...scene.frames.map(({ id, title }) => `- ${id}: the enclosure "${title ?? id}"`),
    ...scene.wires.flatMap(({ id, ends, label }) =>
      ends
        ? [
            `- ${id}: the line from "${textOf(ends[0])}" to "${textOf(ends[1])}"${label ? `, labeled "${label.text}"` : ""}`,
          ]
        : [],
    ),
  ].join("\n");
}
