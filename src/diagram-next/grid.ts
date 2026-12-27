/**
 * Grids: rows of id strings, as CSS `grid-template-areas`. An id repeated in adjacent cells spans
 * them. Tracks fit their largest cell, gaps widen to fit the labels of edges that cross them, and
 * every gap's middle becomes a routing channel. Groups are grids, with an optional enclosure.
 */
import type { Context, Json, Kind } from "./context.ts";
import { chip, fonts, layout } from "./style.ts";
import type { Box, Scene, Side } from "./types.ts";

const {
  enclosurePad: pad,
  frameTitle: titleHeight,
  labelPad,
  laneRoom,
  outerChannel,
} = layout.grid;
const defaultGap = layout.grid.gap;
/** The most a gap widens to put a label beside a fan's bends. */
const fanExtra = 60;

interface Cell {
  id: string;
  col: number;
  row: number;
  cols: number;
  rows: number;
  box: Box;
}

/**
 * Lay out a grid spec (`grid`, `gap`, `align`, `same`) as one box; `owner` names it in messages.
 * `outer` adds routing channels around the grid; a drawn enclosure leaves them out, so edges
 * that leave its members go around the enclosure instead of along its border.
 */
export function gridBox(
  owner: string,
  spec: Json,
  ctx: Context,
  rowsKey = "grid",
  outer = true,
): Box {
  const rows = parseRows(spec[rowsKey], owner, ctx);
  const cells = spansOf(rows, owner, ctx);
  const gap = gapOf(spec.gap, ctx, owner);
  const align = (spec.align as string | undefined) ?? "center";
  const nCols = Math.max(0, ...rows.map((r) => r.length));
  const nRows = rows.length;

  const same = spec.same;
  if (same) {
    const leaves = cells.map((c) => c.box).filter((b) => b.resize);
    const w = same === "height" ? 0 : Math.max(0, ...leaves.map((b) => b.w));
    const h = same === "width" ? 0 : Math.max(0, ...leaves.map((b) => b.h));
    for (const b of leaves) b.resize?.(w, h);
  }

  const colGaps = Array<number>(Math.max(0, nCols - 1)).fill(gap[0]);
  const rowGaps = Array<number>(Math.max(0, nRows - 1)).fill(gap[1]);
  widenForLabels(cells, colGaps, ctx);
  const colW = tracks(cells, nCols, "col", "cols", "w", colGaps);
  const rowH = tracks(cells, nRows, "row", "rows", "h", rowGaps);
  const starts = (sizes: number[], gaps: number[]) => {
    const out = [0];
    for (const [i, s] of sizes.entries()) out.push((out[i] as number) + s + (gaps[i] ?? 0));
    return out;
  };
  const xs = starts(colW, colGaps);
  const ys = starts(rowH, rowGaps);
  const w = xs[nCols] as number;
  const h = ys[nRows] as number;
  const ids = cells.flatMap((c) => c.box.ids);
  return {
    w,
    h,
    ids,
    place(scene: Scene, x: number, y: number) {
      // Where a cell of `size` starts in tracks i..i+n, as `align` puts it.
      const at = (starts: number[], gaps: number[], i: number, n: number, size: number) => {
        const room = (starts[i + n] as number) - (starts[i] as number) - (gaps[i + n - 1] ?? 0);
        const off = align === "start" ? 0 : align === "end" ? room - size : (room - size) / 2;
        return (starts[i] as number) + off;
      };
      for (const c of cells)
        c.box.place(
          scene,
          x + at(xs, colGaps, c.col, c.cols, c.box.w),
          y + at(ys, rowGaps, c.row, c.rows, c.box.h),
        );
      for (let i = 0; i < colGaps.length; i++)
        scene.channels.x.push(x + (xs[i + 1] as number) - (colGaps[i] as number) / 2);
      for (let i = 0; i < rowGaps.length; i++)
        scene.channels.y.push(y + (ys[i + 1] as number) - (rowGaps[i] as number) / 2);
      if (outer) {
        scene.channels.x.push(x - outerChannel, x + w + outerChannel);
        scene.channels.y.push(y - outerChannel, y + h + outerChannel);
      }
    },
  };
}

/** A group node: a nested grid, drawn as an enclosure when it has a title, role, or frame. */
export const groupKind: Kind = {
  options: ["title", "gap", "align", "same", "frame"],
  build(id, spec, ctx) {
    const title = typeof spec.title === "string" ? spec.title : undefined;
    const tab = typeof spec.frame === "string" ? spec.frame : undefined;
    const drawn =
      title !== undefined ||
      tab !== undefined ||
      (spec.role !== undefined && spec.role !== "default") ||
      !!spec.category;
    const inner = gridBox(id, spec, ctx, "group", !drawn);
    const style = ctx.style(spec, id);
    // A title chip straddles the top edge, so the edge sits half a chip below the box's top.
    const lift = title && !tab ? chip.h / 2 : 0;
    const top = !drawn
      ? 0
      : tab
        ? pad + titleHeight
        : title
          ? lift + chip.h / 2 + chip.gap + pad
          : pad;
    const side = drawn ? pad : 0;
    const lanes = ctx.lanes.get(id);
    const lane = (at: Side) => (drawn && lanes?.has(at) ? laneRoom : 0);
    const [left, above] = [side + lane("left"), top + lane("top")];
    const [right, below] = [side + lane("right"), side + lane("bottom")];
    const titleW = title ? ctx.ts.width(title, fonts.tab) + 2 * chip.padX : 0;
    if (titleW && titleW + 2 * chip.inset > inner.w + left + right)
      inner.w = titleW + 2 * chip.inset - left - right;
    return {
      w: inner.w + left + right,
      h: inner.h + above + below,
      ids: [id, ...inner.ids],
      place(scene, x, y) {
        inner.place(scene, x + left, y + above);
        const { x: xs, y: ys } = scene.channels;
        if (lane("left")) xs.push(x + left - laneRoom);
        if (lane("right")) xs.push(x + left + inner.w + laneRoom);
        if (lane("top")) ys.push(y + above - laneRoom);
        if (lane("bottom")) ys.push(y + above + inner.h + laneRoom);
        // A nested group or kind holds derived ids (messages, wires) that `ids` leaves out.
        scene.groups[id] = [...new Set(inner.ids.flatMap((i) => [i, ...(scene.groups[i] ?? [])]))];
        if (drawn)
          scene.frames.push({
            id,
            rect: { x, y: y + lift, w: inner.w + left + right, h: inner.h + above + below - lift },
            ...(title && { title }),
            ...(titleW && { titleW }),
            ...(tab && { tab }),
            ...style,
          });
      },
    };
  },
};

function parseRows(value: unknown, owner: string, ctx: Context): string[][] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((r) => typeof r !== "string")) {
    ctx.error("grid", `${owner}: a grid is an array of row strings, such as ["a b", ". c"].`, [
      owner,
    ]);
    return [];
  }
  return (value as string[]).map((r) => r.trim().split(/\s+/).filter(Boolean));
}

/** Cells from rows: each id's cells must form one rectangle. */
function spansOf(rows: string[][], owner: string, ctx: Context): Cell[] {
  const seen = new Map<string, { c0: number; c1: number; r0: number; r1: number; n: number }>();
  rows.forEach((row, r) => {
    row.forEach((id, c) => {
      if (id === ".") return;
      const s = seen.get(id);
      if (!s) seen.set(id, { c0: c, c1: c, r0: r, r1: r, n: 1 });
      else Object.assign(s, { c0: Math.min(s.c0, c), c1: Math.max(s.c1, c), r1: r, n: s.n + 1 });
    });
  });
  const cells: Cell[] = [];
  for (const [id, s] of seen) {
    const cols = s.c1 - s.c0 + 1;
    const rowsN = s.r1 - s.r0 + 1;
    if (
      cols * rowsN !== s.n ||
      rows.slice(s.r0, s.r1 + 1).some((r) => r.slice(s.c0, s.c1 + 1).some((x) => x !== id))
    ) {
      ctx.error(
        "grid-span",
        `${owner}: the cells of "${id}" do not form a rectangle. Repeat an id only in adjacent cells, or give it one cell.`,
        [id],
      );
      continue;
    }
    const box = ctx.box(id, `${owner === "root" ? "grid" : `${owner}'s grid`}`);
    if (box) cells.push({ id, col: s.c0, row: s.r0, cols, rows: rowsN, box });
  }
  return cells;
}

function gapOf(value: unknown, ctx: Context, owner: string): [number, number] {
  if (value === undefined) return [...defaultGap];
  if (typeof value === "number") return [value, value];
  if (Array.isArray(value) && value.length === 2 && value.every((v) => typeof v === "number"))
    return value as [number, number];
  ctx.warn("gap", `${owner}: gap is a number or [across, down].`, [owner]);
  return [...defaultGap];
}

/** Track sizes: single-track cells first, then spanning cells share their excess evenly. */
function tracks(
  cells: Cell[],
  n: number,
  at: "col" | "row",
  span: "cols" | "rows",
  dim: "w" | "h",
  gaps: number[],
): number[] {
  const size = Array<number>(n).fill(0);
  for (const c of cells)
    if (c[span] === 1) size[c[at]] = Math.max(size[c[at]] as number, c.box[dim]);
  for (const c of cells) {
    if (c[span] === 1) continue;
    let have = 0;
    for (let i = c[at]; i < c[at] + c[span]; i++)
      have += (size[i] as number) + (i > c[at] ? (gaps[i - 1] as number) : 0);
    const extra = (c.box[dim] - have) / c[span];
    if (extra > 0)
      for (let i = c[at]; i < c[at] + c[span]; i++) size[i] = (size[i] as number) + extra;
  }
  return size;
}

/** Widen the gap between side-by-side cells so the label of an edge between them fits. */
function widenForLabels(cells: Cell[], colGaps: number[], ctx: Context) {
  const cellOf = new Map<string, Cell>();
  for (const c of cells) for (const id of c.box.ids) cellOf.set(id, c);
  for (const e of ctx.edges) {
    if (!e.label) continue;
    const a = cellOf.get(e.from.split(".")[0] as string);
    const b = cellOf.get(e.to.split(".")[0] as string);
    if (!a || !b || a === b) continue;
    const [l, r] = a.col < b.col ? [a, b] : [b, a];
    const sharesRow = l.row < r.row + r.rows && r.row < l.row + l.rows;
    const gapIndex = l.col + l.cols - 1;
    if (!sharesRow || r.col !== gapIndex + 1) continue;
    const width = ctx.labelWidth(e.label);
    // Edges that fan out to other rows bend in the middle of the gap, so the label needs half of it.
    const fans = ctx.edges.some((o) => {
      if (o === e || (o.from !== e.from && o.to !== e.to)) return false;
      const [c, d] = [
        cellOf.get(o.from.split(".")[0] as string),
        cellOf.get(o.to.split(".")[0] as string),
      ];
      if (!c || !d || c.row === d.row) return false;
      return Math.min(c.col, d.col) <= gapIndex && Math.max(c.col, d.col) > gapIndex;
    });
    const need = width + (fans ? Math.min(width, fanExtra) : 0) + labelPad;
    if ((colGaps[gapIndex] as number) < need) colGaps[gapIndex] = need;
  }
}
