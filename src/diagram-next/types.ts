/**
 * The types every stage shares: geometry, the drawn items a layout emits, diagnostics, and the
 * `Box` that a grid cell or a kind lays out as. Coordinates are SVG units, y grows downward.
 */
import type { Measure } from "../figure/font.ts";
import type { DataResult } from "./data.ts";

export interface Vec {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Role = "default" | "accent" | "warning" | "muted" | "external";

/** Options that any element takes, from its own object or from `set`. */
export interface Style {
  role?: Role;
  category?: string;
  stepOnly?: boolean;
}

export interface Diagnostic {
  severity: "error" | "warning";
  code: string;
  message: string;
  ids: string[];
}

/** One placed line of text. `x` is its center, or its start when `start` is set. */
export interface TextLine {
  text: string;
  x: number;
  y: number;
  size: number;
  weight: number;
  mono?: boolean;
  muted?: boolean;
  start?: boolean;
  /** Draw a band of the background color behind it, for text over lines. */
  halo?: boolean;
}

/** The shapes the renderer can outline. Kinds draw everything else as decorations. */
export type ShapeKind =
  | "box"
  | "cylinder"
  | "queue"
  | "doc"
  | "io"
  | "actor"
  | "note"
  | "decision"
  | "text"
  | "start"
  | "end"
  | "cell"
  | "record"
  | "span"
  | "value"
  | "event";

/** A drawn shape. `rect` is what edges attach to and what overlap checks use. */
export interface Shape extends Style {
  id: string;
  kind: ShapeKind;
  rect: Rect;
  lines: TextLine[];
  icon?: { name: string; rect: Rect };
  replicas?: number;
  /** Owner of a member, such as the record of a row: edges to the member ignore it. */
  parent?: string;
  /** Sides an edge may attach to, when not all four. */
  sides?: Side[];
  /** A numbered badge on the shape's top-left corner. */
  pin?: number;
  /** Laid out by a kind, so edges may run over it (lifelines, axis rules). */
  passive?: boolean;
  /** A timeline span's state, drawn as its fill. */
  look?: "ready" | "waiting";
  /** A record's inner rules as path data, drawn over its members with its outline. */
  rules?: string;
}

export type Side = "top" | "right" | "bottom" | "left";

/** A drawn line between two points, routed or placed by a kind. */
export interface Wire extends Style {
  id: string;
  points: Vec[];
  /** The element ids it joins, when it joins shapes or drawn groups, for checks and steps. */
  ends?: [string, string];
  /** Points are the start, a control point, and the end of a quadratic curve. */
  curve?: boolean;
  dashed?: boolean;
  head?: Head;
  tail?: Head;
  label?: { text: string; rect: Rect };
}

export type Head = "filled" | "open";

/** An enclosure or a UML fragment: a rectangle with a title, and dividers for `else` branches. */
export interface Frame extends Style {
  id: string;
  rect: Rect;
  title?: string;
  /** An enclosure title chip's width. */
  titleW?: number;
  /** Draw the title in a corner tab, as a fragment's operator. */
  tab?: string;
  dividers?: Array<{ y: number; label?: string }>;
}

/** Anything else a kind draws: a path in one of the renderer's classes, with its element id. */
export interface Deco extends Style {
  id?: string;
  cls:
    | "lifeline"
    | "bar"
    | "rule"
    | "tick"
    | "mark"
    | "axis"
    | "series"
    | "fill"
    | "bars"
    | "range"
    | "strip"
    | "scrim"
    | "event"
    | "threshold";
  d: string;
  lines?: TextLine[];
  /** A color from the category palette (1 to 4) for an element without a role or category. */
  tone?: number;
  /** The element's name for references, when its lines are not it. */
  label?: string;
  dashed?: boolean;
  /** For an entry of a chart's legend: the elements it highlights, and the area that takes the pointer. */
  legend?: { elements: string[]; area: Rect };
}

/** What the web view needs for a chart's hover crosshair, in SVG units. */
export interface ChartHover {
  /** The plot's left and right edges, the top of its first panel and the bottom of its last. */
  x0: number;
  x1: number;
  top: number;
  bottom: number;
  /** Each x value's position, increasing, and its label. */
  xs: number[];
  xLabels: string[];
  panels: Array<{
    /** The panel's plot top and bottom, which its tooltip stays within. */
    top: number;
    bottom: number;
    series: Array<{
      /** The element id, whose drawn color the hover reuses. */
      id: string;
      name: string;
      /** The point's y at each x; null for a gap, and for bands. */
      ys: Array<number | null>;
      /** The value at each x as the tooltip shows it, with its unit; empty for a gap. */
      values: string[];
    }>;
  }>;
}

/** Everything a layout emits, in absolute coordinates. */
export interface Scene {
  shapes: Shape[];
  wires: Wire[];
  frames: Frame[];
  decos: Deco[];
  /** Free text outside shapes: lane headings, ticks, ruler labels. */
  texts: TextLine[];
  /** Gap middles of every grid, for routing. */
  channels: { x: number[]; y: number[] };
  /** Group id to the element ids it holds, so a step can focus a group. */
  groups: Record<string, string[]>;
  /** Hover data of each chart. */
  charts: ChartHover[];
  /**
   * What an animation's script shows later, by id: with which message it appears, which is itself
   * for a message or note.
   */
  hidden: Record<string, string>;
}

/**
 * A laid-out cell: its size, and `place`, which emits its items with its top left at x, y.
 * `resize` exists on shapes that `same` may stretch.
 */
export interface Box {
  w: number;
  h: number;
  place(scene: Scene, x: number, y: number): void;
  resize?(w: number, h: number): void;
  /** Ids this box holds, for groups and for the grid's gap widening. */
  ids: string[];
}

/** What the compiler looks up outside itself. */
export interface Lookups {
  measure: Measure;
  icons: IconSet;
  /** The text of a chart's data reference (`data.ts`); without it, charts cannot read data. */
  data?: (ref: string) => DataResult;
}

/** The icons a diagram may draw: each one's markup on the icon grid, and every name. */
export interface IconSet {
  /** The markup of a known icon; undefined for any other name. */
  body: (name: string) => string | undefined;
  names: readonly string[];
}

/** A new scene with nothing in it, for a layout to fill. */
export const emptyScene = (): Scene => ({
  shapes: [],
  wires: [],
  frames: [],
  decos: [],
  texts: [],
  channels: { x: [], y: [] },
  groups: {},
  charts: [],
  hidden: {},
});
