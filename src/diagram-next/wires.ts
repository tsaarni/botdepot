/**
 * The one way to add a wire to a scene, for routed edges and for the lines kinds draw. Callers
 * resolve the wire's `set` options with `Context.wireOptions` first.
 */
import { fonts } from "./style.ts";
import type { Typesetter } from "./text.ts";
import type { Head, Rect, Scene, Style, Vec, Wire } from "./types.ts";

/** A wire to add: its geometry, look, and label text, with `set` options already applied. */
export interface WireSpec extends Style {
  id: string;
  points: Vec[];
  /** The element ids it joins, for checks; leave out when it joins no shapes. */
  ends?: [string, string];
  curve?: boolean;
  dashed?: boolean;
  head?: Head;
  tail?: Head;
  label?: string;
}

/**
 * Push `spec` to `scene.wires` and return it. A label goes where `labelAt` puts a box of the
 * label's width and height; a kind passes its own spot, and routing passes one clear of shapes.
 */
export function addWire(
  scene: Scene,
  ts: Typesetter,
  spec: WireSpec,
  labelAt: (w: number, h: number) => Rect,
): Wire {
  const { label, ...rest } = spec;
  const wire: Wire = {
    id: rest.id,
    points: rest.points,
    ...(rest.ends && { ends: rest.ends }),
    ...(rest.curve && { curve: true }),
    ...(rest.dashed && { dashed: true }),
    ...(rest.head && { head: rest.head }),
    ...(rest.tail && { tail: rest.tail }),
    ...(rest.role && { role: rest.role }),
    ...(rest.category && { category: rest.category }),
    ...(rest.stepOnly && { stepOnly: true }),
  };
  if (label) {
    const w = ts.width(label, fonts.edge) + 8;
    const h = fonts.edge.size * fonts.lineHeight;
    wire.label = { text: label, rect: labelAt(w, h) };
  }
  scene.wires.push(wire);
  return wire;
}
