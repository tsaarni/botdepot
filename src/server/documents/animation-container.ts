/**
 * The layout of the rows, columns, and grids of an animation: how large one is with what it holds,
 * and where each thing in it goes. It keeps the largest size it had, so nothing beside it is ever
 * covered.
 */
import type { Vec } from "../../figure/curve.ts";
import type { Place } from "../../figure/recording.ts";
import { FRAME_PADDING, looks } from "./animation-looks.ts";

interface Size {
  w: number;
  h: number;
}

/** What a script asks for. */
export interface ContainerSpec {
  kind: "row" | "column" | "grid";
  /** Of a grid. */
  columns: number;
  /** Between two things, or between two slots. */
  spacing: number;
  /** How many places it has; without it, as many as it holds. */
  slots?: number;
  hasTitle: boolean;
  hasOutline: boolean;
}

/** The most that a container had to hold so far. */
export interface ContainerSize {
  /** Its largest thing. */
  cell: Size;
  /** Of all things in a line. */
  content: Size;
  count: number;
  title: number;
}

export const emptySize = (): ContainerSize => ({
  cell: { w: 0, h: 0 },
  content: { w: 0, h: 0 },
  count: 0,
  title: 0,
});

/** The place of a thing when nothing is known about what will be there. */
const EMPTY_CELL = 34;
/** Between the outline of a slot and its largest thing, so that the two lines stay apart. */
const SLOT_MARGIN = 4;
/** Between the title and what is under it. */
const TITLE_GAP = 8;

/** Whether all places have the same size. */
const isEven = ({ kind, slots }: ContainerSpec) => kind === "grid" || slots !== undefined;

/** The size of a container that had `known` once and holds `items` now. */
export function grown(
  { kind, spacing }: ContainerSpec,
  known: ContainerSize,
  items: readonly Size[],
): ContainerSize {
  const { cell, content } = known;
  const [widths, heights] = [items.map(({ w }) => w), items.map(({ h }) => h)];
  const most = (sizes: number[]) => Math.max(0, ...sizes);
  const line = (sizes: number[]) =>
    sizes.reduce((sum, size) => sum + size, 0) + spacing * Math.max(0, sizes.length - 1);
  const isRow = kind === "row";
  return {
    cell: { w: Math.max(cell.w, most(widths)), h: Math.max(cell.h, most(heights)) },
    content: {
      w: Math.max(content.w, isRow ? line(widths) : most(widths)),
      h: Math.max(content.h, isRow ? most(heights) : line(heights)),
    },
    count: Math.max(known.count, items.length),
    title: known.title,
  };
}

/** The outer size of a container, and the places in it, counted from its center. */
export class ContainerLayout {
  readonly w: number;
  readonly h: number;
  private readonly spec: ContainerSpec;
  /** One place, with the margin of a slot. */
  private readonly cell: Size;
  private readonly count: number;
  private readonly columns: number;
  private readonly content: Size;
  /** The top left of what it holds. */
  private readonly start: Vec;

  constructor(spec: ContainerSpec, size: ContainerSize) {
    const { kind, spacing, slots = 0, hasTitle, hasOutline } = spec;
    const margin = slots ? 2 * SLOT_MARGIN : 0;
    this.spec = spec;
    this.count = Math.max(slots, size.count, 1);
    this.columns = kind === "row" ? this.count : kind === "column" ? 1 : spec.columns;
    this.cell = {
      w: (size.cell.w || EMPTY_CELL) + margin,
      h: (size.cell.h || EMPTY_CELL) + margin,
    };
    const rows = Math.ceil(this.count / this.columns);
    this.content = isEven(spec)
      ? {
          w: this.columns * (this.cell.w + spacing) - spacing,
          h: rows * (this.cell.h + spacing) - spacing,
        }
      : { w: size.content.w || EMPTY_CELL, h: size.content.h || EMPTY_CELL };
    const padding = hasOutline ? FRAME_PADDING : 0;
    const above = padding + (hasTitle ? looks.title.height + TITLE_GAP : 0);
    this.w = Math.max(this.content.w, size.title) + 2 * padding;
    this.h = above + this.content.h + padding;
    this.start = { x: -this.content.w / 2, y: above - this.h / 2 };
  }

  /** The outlines of the places. */
  slots(): Place[] {
    const { w, h } = this.cell;
    return Array.from({ length: this.spec.slots ?? 0 }, (_, i) => ({ ...this.even(i), w, h }));
  }

  /** The center of each of `items`, in their order. */
  centers(items: readonly Size[]): Vec[] {
    if (isEven(this.spec)) return items.map((_, i) => this.even(i));
    const { x, y } = this.start;
    let passed = 0;
    return items.map(({ w, h }) => {
      const before = passed;
      const isRow = this.spec.kind === "row";
      passed += (isRow ? w : h) + this.spec.spacing;
      return isRow
        ? { x: x + before + w / 2, y: y + this.content.h / 2 }
        : { x: x + this.content.w / 2, y: y + before + h / 2 };
    });
  }

  private even(i: number): Vec {
    const { w, h } = this.cell;
    const { spacing } = this.spec;
    return {
      x: this.start.x + (i % this.columns) * (w + spacing) + w / 2,
      y: this.start.y + Math.floor(i / this.columns) * (h + spacing) + h / 2,
    };
  }
}
