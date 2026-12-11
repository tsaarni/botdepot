/**
 * A uniform grid over rectangles, so the checks compare an element only with those near it.
 */

import type { Rect } from "../geometry.ts";

/** The side of a grid cell, in units: about a shape and its gap. */
const cellSize = 128;
/** How far a rectangle reaches past its edges, so touching rectangles still meet. */
const reach = 1;
/** A rectangle over more cells than this meets everything. */
const maxCells = 1024;

/** Items by the grid cells their rectangles cover; items are their indices in the input list. */
export class SpatialIndex {
  private readonly cells = new Map<string, number[]>();
  /** Each item's cells, or undefined for an item that meets everything. */
  private readonly itemCells: Array<string[] | undefined>;
  private readonly everywhere: number[] = [];

  /** Index each item's rectangles; candidates may include more items than truly meet. */
  constructor(rectsOfItems: ReadonlyArray<ReadonlyArray<Rect>>) {
    this.itemCells = rectsOfItems.map(cellsOfAll);
    this.itemCells.forEach((keys, item) => {
      if (!keys) this.everywhere.push(item);
      for (const key of keys ?? []) {
        const cell = this.cells.get(key);
        if (cell) cell.push(item);
        else this.cells.set(key, [item]);
      }
    });
  }

  /** The items whose rectangles may meet `rect`, in ascending order; callers check them exactly. */
  near(rect: Rect): number[] {
    return this.inCells(cellsOf(rect));
  }

  /** The pairs of items whose rectangles may meet, as `[i, j]` with `i < j`, in ascending order. */
  pairs(): Array<[number, number]> {
    return this.itemCells.flatMap((keys, i) =>
      this.inCells(keys)
        .filter((j) => j > i)
        .map((j): [number, number] => [i, j]),
    );
  }

  /** The items in `keys`, and those that meet everything; every item when `keys` is undefined. */
  private inCells(keys: string[] | undefined): number[] {
    if (!keys) return this.itemCells.map((_, item) => item);
    const found = new Set(this.everywhere);
    for (const key of keys) for (const item of this.cells.get(key) ?? []) found.add(item);
    return [...found].sort((a, b) => a - b);
  }
}

/** The cells of all the rectangles, or undefined when one of them meets everything. */
function cellsOfAll(rects: ReadonlyArray<Rect>): string[] | undefined {
  const keys = new Set<string>();
  for (const rect of rects) {
    const cells = cellsOf(rect);
    if (!cells) return undefined;
    for (const key of cells) keys.add(key);
  }
  return [...keys];
}

/** The keys of the cells a rectangle covers, reach included, or undefined for too many. */
function cellsOf(rect: Rect): string[] | undefined {
  const x0 = Math.floor((Math.min(rect.x, rect.x + rect.width) - reach) / cellSize);
  const x1 = Math.floor((Math.max(rect.x, rect.x + rect.width) + reach) / cellSize);
  const y0 = Math.floor((Math.min(rect.y, rect.y + rect.height) - reach) / cellSize);
  const y1 = Math.floor((Math.max(rect.y, rect.y + rect.height) + reach) / cellSize);
  if (!((x1 - x0 + 1) * (y1 - y0 + 1) <= maxCells)) return undefined;
  const keys: string[] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) keys.push(`${x},${y}`);
  return keys;
}
