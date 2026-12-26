/**
 * Every node shape in one table: how its text sets its size, its outline for drawing, and its
 * outline as a polygon that edges clip to. A new shape is one entry here.
 */
import { center, intersect } from "./geom.ts";
import { corner, fonts, layout } from "./style.ts";
import { placeBlock, type Typesetter } from "./text.ts";
import type { Box, Rect, Scene, Shape, ShapeKind, Style, TextLine, Vec } from "./types.ts";

/** A node as the document gives it, after `set` is merged in. */
export interface NodeSpec extends Style {
  kind: ShapeKind;
  label: string;
  sub?: string;
  icon?: string;
  width?: number;
  height?: number;
  mono?: boolean;
  replicas?: number;
  labelSide?: "top" | "right" | "bottom" | "left";
  pin?: number;
  /** A text's icon left of its label, in bold, as a timeline lane's header. */
  inlineIcon?: boolean;
  bold?: boolean;
}

interface ShapeDef {
  /** Padding around the text block, per side: [x, y]. */
  pad: [number, number];
  min: [number, number];
  wrap: number;
  /** Grow the padded text size to the shape's size. */
  grow?: (w: number, h: number) => [number, number];
  /** Where the text block's top sits below the rect's top, beyond centering. */
  textShift?: number;
  outline: (r: Rect) => string;
  detail?: (r: Rect) => string;
  poly: (r: Rect) => Vec[];
}

const corners = (r: Rect): Vec[] => [
  { x: r.x, y: r.y },
  { x: r.x + r.w, y: r.y },
  { x: r.x + r.w, y: r.y + r.h },
  { x: r.x, y: r.y + r.h },
];
const rectPath = (r: Rect, rx = corner.shape) =>
  `M${r.x + rx} ${r.y}h${r.w - 2 * rx}a${rx} ${rx} 0 0 1 ${rx} ${rx}v${r.h - 2 * rx}a${rx} ${rx} 0 0 1 ${-rx} ${rx}h${2 * rx - r.w}a${rx} ${rx} 0 0 1 ${-rx} ${-rx}v${2 * rx - r.h}a${rx} ${rx} 0 0 1 ${rx} ${-rx}Z`;
const polyPath = (ps: Vec[]) => `M${ps.map((p) => `${p.x} ${p.y}`).join("L")}Z`;
const ellipse = (c: Vec, rx: number, ry: number, n = 24): Vec[] =>
  Array.from({ length: n }, (_, i) => ({
    x: c.x + rx * Math.cos((2 * Math.PI * i) / n),
    y: c.y + ry * Math.sin((2 * Math.PI * i) / n),
  }));
/** A cylinder's cap height, as in the JS renderer: 7% of the width, within 6 to 12. */
const capOf = (w: number) => Math.min(12, Math.max(6, w * 0.07));
const { cap, spanInset, slant, wave, fold, icon: iconSize, stack } = layout.shape;

const box: ShapeDef = {
  pad: [16, 11],
  min: [104, 46],
  wrap: 220,
  outline: rectPath,
  poly: corners,
};
const dot = (d: number): ShapeDef => ({
  pad: [0, 0],
  min: [d, d],
  wrap: 320,
  outline: (r) => polyPath(ellipse({ x: r.x + r.w / 2, y: r.y + r.h / 2 }, r.w / 2, r.h / 2, 32)),
  poly: (r) => ellipse({ x: r.x + r.w / 2, y: r.y + r.h / 2 }, r.w / 2, r.h / 2, 16),
});

export const shapeDefs: Record<ShapeKind, ShapeDef> = {
  box,
  cell: { ...box, pad: [8, 4], min: [0, 26], outline: (r) => rectPath(r, 0) },
  record: { ...box, outline: rectPath },
  span: {
    ...box,
    pad: [9, 4],
    min: [0, 24],
    outline: (r) => rectPath({ ...r, x: r.x + spanInset, w: Math.max(1, r.w - 2 * spanInset) }),
  },
  cylinder: {
    ...box,
    grow: (w, h) => [w, h + 2 * cap],
    textShift: cap,
    outline: (r) => {
      const k = capOf(r.w);
      return `M${r.x} ${r.y + k}a${r.w / 2} ${k} 0 0 1 ${r.w} 0v${r.h - 2 * k}a${r.w / 2} ${k} 0 0 1 ${-r.w} 0Z`;
    },
    detail: (r) => {
      const k = capOf(r.w);
      return `M${r.x} ${r.y + k}a${r.w / 2} ${k} 0 0 0 ${r.w} 0`;
    },
    poly: cylinderPoly,
  },
  queue: {
    ...box,
    grow: (w, h) => [w + 2 * cap, h],
    outline: (r) =>
      `M${r.x + cap} ${r.y}h${r.w - 2 * cap}a${cap} ${r.h / 2} 0 0 1 0 ${r.h}h${2 * cap - r.w}a${cap} ${r.h / 2} 0 0 1 0 ${-r.h}Z`,
    detail: (r) => `M${r.x + r.w - cap} ${r.y}a${cap} ${r.h / 2} 0 0 0 0 ${r.h}`,
    poly: queuePoly,
  },
  doc: {
    ...box,
    grow: (w, h) => [w, h + wave],
    textShift: -wave / 2,
    outline: (r) =>
      `M${r.x} ${r.y}h${r.w}v${r.h - wave}c${-r.w / 4} ${-2 * wave} ${-r.w / 4} ${2 * wave} ${-r.w / 2} ${wave}s${-r.w / 4} ${-wave} ${-r.w / 2} 0V${r.y}Z`,
    poly: docPoly,
  },
  io: {
    ...box,
    grow: (w, h) => [w + 2 * slant, h],
    outline: (r) => polyPath(ioPoly(r)),
    poly: (r) => ioPoly(r),
  },
  decision: {
    ...box,
    pad: [28, 14],
    min: [80, 52],
    // As the JS renderer: one side's padding, then grown to the rhombus that holds the text.
    grow: (w, h) => [(w - 28) * 1.5, (h - 14) * 1.7],
    outline: (r) => polyPath(diamond(r)),
    poly: diamond,
  },
  note: {
    ...box,
    pad: [12, 9],
    wrap: 320,
    outline: (r) => `M${r.x} ${r.y}h${r.w - fold}l${fold} ${fold}V${r.y + r.h}H${r.x}Z`,
    detail: (r) => `M${r.x + r.w - fold} ${r.y}v${fold}h${fold}`,
  },
  actor: {
    ...box,
    pad: [2, 2],
    min: [36, 0],
    grow: (w, h) => [w, h + 36],
    textShift: 18,
    outline: () => "",
    detail: (r) => {
      const cx = r.x + r.w / 2;
      const t = r.y;
      return `M${cx + 5.5} ${t + 6.5}a5.5 5.5 0 1 1 -11 0a5.5 5.5 0 1 1 11 0M${cx} ${t + 12}V${t + 22}M${cx - 8} ${t + 15.5}H${cx + 8}M${cx} ${t + 22}L${cx - 6.5} ${t + 30}M${cx} ${t + 22}L${cx + 6.5} ${t + 30}`;
    },
  },
  text: { ...box, pad: [4, 4], min: [0, 0], wrap: 320, outline: () => "" },
  start: dot(16),
  end: dot(20),
  event: dot(9),
  value: {
    ...box,
    pad: [12, 4],
    min: [0, 24],
    outline: (r) => polyPath(bandPoly(r)),
    poly: bandPoly,
  },
};

/** `n + 1` points of `at` for t from 0 to 1. */
const sample = (n: number, at: (t: number) => Vec): Vec[] =>
  Array.from({ length: n + 1 }, (_, i) => at(i / n));

function cylinderPoly(r: Rect): Vec[] {
  const k = capOf(r.w);
  const x = (t: number) => r.x + (r.w / 2) * (1 - Math.cos(Math.PI * t));
  const bow = (t: number) => k * (1 - Math.sin(Math.PI * t));
  return [
    ...sample(12, (t) => ({ x: x(t), y: r.y + bow(t) })),
    ...sample(12, (t) => ({ x: x(1 - t), y: r.y + r.h - bow(t) })),
  ];
}

function queuePoly(r: Rect): Vec[] {
  const y = (t: number) => r.y + (r.h / 2) * (1 - Math.cos(Math.PI * t));
  const bow = (t: number) => cap * (1 - Math.sin(Math.PI * t));
  return [
    ...sample(12, (t) => ({ x: r.x + r.w - bow(t), y: y(t) })),
    ...sample(12, (t) => ({ x: r.x + bow(t), y: y(1 - t) })),
  ];
}

/** The top corners and the wave along the bottom, right to left, as `doc` draws it. */
function docPoly(r: Rect): Vec[] {
  const y = r.y + r.h - wave;
  const half = (x0: number, [a, b, c, d]: [number, number, number, number]) =>
    sample(8, (t) => {
      const u = 1 - t;
      return {
        x: x0 - (r.w / 4) * (3 * u * u * t + 3 * u * t * t + 2 * t ** 3),
        y: y + wave * (a * u ** 3 + 3 * b * u * u * t + 3 * c * u * t * t + d * t ** 3),
      };
    });
  return [
    { x: r.x, y: r.y },
    { x: r.x + r.w, y: r.y },
    ...half(r.x + r.w, [0, -2, 2, 1]),
    // The path's "s" mirrors the first half's control point.
    ...half(r.x + r.w / 2, [1, 0, 0, 0]),
  ];
}

function bandPoly(r: Rect): Vec[] {
  const t = Math.min(8, r.w / 4);
  const m = r.y + r.h / 2;
  return [
    { x: r.x, y: m },
    { x: r.x + t, y: r.y },
    { x: r.x + r.w - t, y: r.y },
    { x: r.x + r.w, y: m },
    { x: r.x + r.w - t, y: r.y + r.h },
    { x: r.x + t, y: r.y + r.h },
  ];
}

function ioPoly(r: Rect): Vec[] {
  return [
    { x: r.x + slant, y: r.y },
    { x: r.x + r.w, y: r.y },
    { x: r.x + r.w - slant, y: r.y + r.h },
    { x: r.x, y: r.y + r.h },
  ];
}

function diamond(r: Rect): Vec[] {
  const c = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  return [
    { x: c.x, y: r.y },
    { x: r.x + r.w, y: c.y },
    { x: c.x, y: r.y + r.h },
    { x: r.x, y: c.y },
  ];
}

/** A shape node as a grid cell: measured now, and stretchable by `same`. */
export function shapeBox(id: string, spec: NodeSpec, ts: Typesetter): Box {
  const def = shapeDefs[spec.kind];
  const plain = spec.kind === "note" || spec.kind === "text" || spec.kind === "cell";
  const labelStyle =
    plain && !spec.bold
      ? {
          ...fonts.small,
          size: spec.kind === "text" ? fonts.label.size : fonts.small.size,
          mono: spec.mono,
        }
      : { ...fonts.label, mono: spec.mono };
  const dotKind = spec.kind === "start" || spec.kind === "end" || spec.kind === "event";
  const block = ts.block(
    [
      [spec.label, labelStyle],
      [spec.sub, { ...fonts.small, muted: true }],
    ],
    spec.width ? spec.width - 2 * def.pad[0] : def.wrap,
  );
  const iconLeft =
    spec.icon && (spec.inlineIcon || (spec.kind !== "text" && spec.kind !== "actor"));
  const iconAbove = spec.icon && spec.kind === "text" && !spec.inlineIcon;
  let tw = block.w + (iconLeft ? iconSize.left + iconSize.gap : 0);
  let th = Math.max(block.h, iconLeft ? iconSize.left : 0) + (iconAbove ? iconSize.above + 6 : 0);
  if (dotKind) [tw, th] = [0, 0];
  let [w, h] = def.grow
    ? def.grow(tw + 2 * def.pad[0], th + 2 * def.pad[1])
    : [tw + 2 * def.pad[0], th + 2 * def.pad[1]];
  w = spec.width ?? Math.max(w, def.min[0]);
  h = spec.height ?? Math.max(h, def.min[1]);
  const extra = ((spec.replicas ?? 1) - 1) * stack;
  const b: Box = {
    w: w + extra,
    h: h + extra,
    ids: [id],
    // `same` sizes peers such as boxes; notes, text, and dots keep their own size.
    ...(!["note", "text", "start", "end", "event", "actor"].includes(spec.kind) && {
      resize(nw: number, nh: number) {
        if (!spec.width) w = Math.max(w, nw - extra);
        if (!spec.height) h = Math.max(h, nh - extra);
        b.w = w + extra;
        b.h = h + extra;
      },
    }),
    place(scene: Scene, x: number, y: number) {
      const rect = { x, y: y + extra, w, h };
      const cx = x + w / 2 + (iconLeft ? (iconSize.left + iconSize.gap) / 2 : 0);
      let top =
        y + extra + (h - th) / 2 + (def.textShift ?? 0) + (iconAbove ? iconSize.above + 6 : 0);
      if (spec.kind === "actor") top = y + extra + 36;
      const shape: Shape = {
        id,
        kind: spec.kind,
        rect,
        lines: dotKind ? [] : placeBlock(block, cx, top),
        role: spec.role,
        category: spec.category,
        stepOnly: spec.stepOnly,
        ...(spec.replicas && { replicas: spec.replicas }),
        ...(spec.pin && { pin: spec.pin }),
      };
      if (spec.icon) {
        const s = iconAbove ? iconSize.above : iconSize.left;
        shape.icon = {
          name: spec.icon,
          rect: iconAbove
            ? { x: x + w / 2 - s / 2, y: top - s - 6, w: s, h: s }
            : { x: cx - block.w / 2 - iconSize.gap - s, y: y + extra + h / 2 - s / 2, w: s, h: s },
        };
      }
      if (dotKind && spec.label) shape.lines = dotLabel(spec, { x, y, w, h }, ts);
      scene.shapes.push(shape);
    },
  };
  return b;
}

/** Where an animation draws another label of a shape, and how much fits. */
export interface LabelSpace {
  x: number;
  /** Whether the label starts at `x`, instead of having its middle there. */
  start?: boolean;
  /** The width it must fit; none for a shape without an outline around its label. */
  room?: number;
  /** How much wider the shape must be for each unit of room. */
  stretch: number;
}

/** The least room between a label and the outline on each side. */
const LABEL_MARGIN = 8;
/** Between a dot and its label. */
const DOT_GAP = 8;

/** The space for another label in one line instead of `line`, the first of the label of `shape`. */
export function labelSpace({ kind, rect, icon }: Shape, line: TextLine): LabelSpace {
  const right = rect.x + rect.w;
  const isDot = kind === "start" || kind === "end" || kind === "event";
  if (isDot)
    return line.x > right
      ? { x: right + DOT_GAP, start: true, stretch: 1 }
      : { ...line, stretch: 1 };
  const isBare = kind === "text" || kind === "actor";
  const { x, start } = line;
  // The icon stays where it is, in front of the label.
  if (icon && icon.rect.x + icon.rect.w <= x) {
    const from = icon.rect.x + icon.rect.w + iconSize.gap;
    return {
      x: from,
      start: true,
      stretch: 2,
      ...(!isBare && { room: right - LABEL_MARGIN - from }),
    };
  }
  if (isBare) return { x, ...(start && { start }), stretch: 1 };
  // What the outline takes on each side at the top or bottom of the line.
  const share = Math.min(0.9, line.size / rect.h);
  const inset =
    { queue: 2 * cap, io: (slant * (1 + share)) / 2, decision: (rect.w * share) / 2 }[
      kind as string
    ] ?? 0;
  return {
    x,
    ...(start && { start }),
    room: rect.w - 2 * (LABEL_MARGIN + inset),
    stretch: kind === "decision" ? 1 / (1 - share) : 1,
  };
}

/** A dot's label beside it, 8 units away: semibold for a start or end, medium for an event. */
function dotLabel(spec: NodeSpec, r: Rect, ts: Typesetter) {
  const side = spec.labelSide ?? "right";
  const lb = ts.block([[spec.label, spec.kind === "event" ? fonts.edge : fonts.label]], 320);
  const gap = DOT_GAP;
  const cy = r.y + r.h / 2;
  const at =
    side === "right"
      ? { x: r.x + r.w + gap + lb.w / 2, y: cy - lb.h / 2 }
      : side === "left"
        ? { x: r.x - gap - lb.w / 2, y: cy - lb.h / 2 }
        : side === "top"
          ? { x: r.x + r.w / 2, y: r.y - gap - lb.h }
          : { x: r.x + r.w / 2, y: r.y + r.h + gap };
  return placeBlock(lb, at.x, at.y);
}

/** Whether edges route around `s`: not a kind's passive shape (lifeline, note) or plain text. */
export const blocksEdges = (s: Shape) => !s.passive && s.kind !== "text";

/** The sides of the shape's outline, and of each copy behind it, which sticks out to the top right. */
function sides({ kind, rect, replicas = 1 }: Shape): Array<[Vec, Vec]> {
  return Array.from({ length: replicas }, (_, i) => {
    const poly = shapeDefs[kind].poly({ ...rect, x: rect.x + i * stack, y: rect.y - i * stack });
    return poly.map((p, j): [Vec, Vec] => [p, poly[(j + 1) % poly.length] as Vec]);
  }).flat();
}

/** Where the segment from outside point `from` to `c`, a point in the shape, first meets its outline. */
export function clip(shape: Shape, from: Vec, c = center(shape.rect)): Vec {
  let best: Vec = c;
  let bestT = Number.POSITIVE_INFINITY;
  for (const [p, q] of sides(shape)) {
    const t = intersect(from, c, p, q);
    if (t !== undefined && t < bestT) {
      bestT = t;
      best = { x: from.x + (c.x - from.x) * t, y: from.y + (c.y - from.y) * t };
    }
  }
  return best;
}

/** Where a leg from `from` that ends at `at`, on a side of the shape's rectangle, meets its outline. */
export function attach(shape: Shape, at: Vec, from: Vec): Vec {
  const { rect } = shape;
  const len = Math.hypot(at.x - from.x, at.y - from.y) || 1;
  const reach = Math.abs(at.x - from.x) > Math.abs(at.y - from.y) ? rect.w : rect.h;
  const end = {
    x: at.x + ((at.x - from.x) / len) * reach,
    y: at.y + ((at.y - from.y) / len) * reach,
  };
  const hits = sides(shape).flatMap(([p, q]) => intersect(from, end, p, q) ?? []);
  if (!hits.length) return at;
  const t = Math.min(...hits);
  return { x: from.x + (end.x - from.x) * t, y: from.y + (end.y - from.y) * t };
}
