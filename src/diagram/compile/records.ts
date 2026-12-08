/**
 * Records and marked text: the grid of a record's cells, and where each member sits.
 */

import type { FontSpec, Measure } from "../../figure/font.ts";
import type { TextLine } from "../drawing.ts";
import type { Element, Membership, Node } from "../elements.ts";
import { anchorOf, type Rect, round, type Side, sideToward, type Vec } from "../geometry.ts";
import { fontsOf, type Metrics, shapes } from "../metrics.ts";
import { quote } from "../signature.ts";
import type { Report, Text } from "./text.ts";

/** A record's grid, relative to the record's top-left corner. */
export interface GridLayout {
  width: number;
  height: number;
  /** Bottom of the title band, and of the header under it; 0 without them. */
  titleBand: number;
  headerBand: number;
  /** Top and left of the cells, after the title, the header, the ruler, and the row labels. */
  top: number;
  left: number;
  unit: number;
  columns: number;
  rows: number;
  /** Where each tab-separated column of text starts, from the start of the cell's text. */
  stops: number[];
  /** Each cell's rectangle at the natural width, in the order of `node.members`. */
  cells: Rect[];
  font: FontSpec;
  /** Ruler labels over each column and beside each row; empty when that side has none. */
  ruler: { top: string[]; left: string[] };
}

/**
 * Records need the layout to place a member inside its parent, and the layout needs records
 * to size a record. The layout creates them and passes its own `bounds`.
 */
export function createRecords(
  m: Metrics,
  measure: Measure,
  report: Report,
  text: Text,
  bounds: (el: Element) => Rect,
) {
  const grids = new Map<Node, GridLayout>();
  const memberRects = new Map<Node, { rect: Rect; lines: TextLine[] }>();
  const fonts = fontsOf(m);
  const { measureNode, textAt, textFont } = text;

  function grid(node: Node): GridLayout {
    const cached = grids.get(node);
    if (cached) return cached;
    const r = shapes.record;
    const o = node.options;
    const columns = Math.max(1, Math.round(o.columns ?? 1));
    const font = { family: o.mono ? m.mono : m.sans, size: m.smallSize, weight: m.textWeight };
    const cells = node.members;
    const header = o.header !== undefined ? [o.header] : [];
    const segments = [...header, ...cells.map((c) => c.label)].map((t) =>
      t.split("\t").map((x) => measure(x, font)),
    );
    const stops: number[] = [0];
    for (let k = 1; k < Math.max(1, ...segments.map((s) => s.length)); k++) {
      const before = segments.filter((s) => s.length > k).map((s) => s[k - 1] as number);
      stops[k] = (stops[k - 1] as number) + Math.max(0, ...before) + r.tabGap;
    }
    const textWidth = (s: number[] = []) =>
      (stops[s.length - 1] as number) + (s[s.length - 1] ?? 0) + 2 * r.cellPad;
    let row = 0;
    let col = 0;
    const placed = cells.map((cell) => {
      const span = cell.membership?.kind === "cell" ? cell.membership.span : 1;
      if (col === 0 && span > columns && span % columns === 0) {
        const at = { row, col, span: columns, rows: span / columns };
        row += at.rows;
        return at;
      }
      const fits = Math.min(span, columns - col);
      if (fits < span)
        report(
          "CELL_SPAN",
          `${cell.id} spans ${span} columns, but ${columns - col} remain in its row. A cell fills the rest of its row or whole rows; split it into two cells.`,
          [cell.id],
        );
      const at = { row, col, span: fits, rows: 1 };
      col += fits;
      if (col >= columns) {
        col = 0;
        row++;
      }
      return at;
    });
    const rows = row + (col > 0 ? 1 : 0);
    const c = measureNode(node);
    const titleBand = node.label ? c.height + 2 * r.padY : 0;
    const headerBand = header.length ? r.row : 0;
    const labels = (side: "top" | "left", n: number) => {
      const f = o.ruler?.[side];
      let first = true;
      const once: Report = (...problem) => {
        if (first) report(...problem);
        first = false;
      };
      return f ? Array.from({ length: n }, (_, i) => rulerLabel(node, side, f, i, once)) : [];
    };
    const ruler = { top: labels("top", columns), left: labels("left", rows) };
    const gutter = ruler.left.length
      ? Math.max(...ruler.left.map((t) => measure(t, fonts.ruler))) + 2 * r.gutterPad
      : 0;
    const needed = Math.max(
      0,
      ...placed.map((p, i) => textWidth(segments[i + header.length]) / p.span),
      (Math.max(
        header.length ? textWidth(segments[0]) : 0,
        c.width + 2 * r.padX,
        columns === 1 ? r.minWidth : 0,
      ) -
        gutter) /
        columns,
    );
    const unit = o.width !== undefined ? (o.width - gutter) / columns : needed;
    const shown = ruler.top.flatMap((t, i) => (t ? [{ i, w: measure(t, fonts.ruler) }] : []));
    const crowded = shown.some((a, k) => {
      const b = shown[k - 1];
      return b !== undefined && b.w / 2 + a.w / 2 + r.rulerGap > (a.i - b.i) * unit;
    });
    if (crowded)
      report("RULER_CROWDED", rulerCrowded(node.id, shown, unit, columns, gutter, r.rulerGap), [
        node.id,
      ]);
    const top = titleBand + headerBand + (ruler.top.length ? r.ruler : 0);
    const g: GridLayout = {
      width: gutter + unit * columns,
      height: top + rows * r.row,
      titleBand,
      headerBand,
      top,
      left: gutter,
      unit,
      columns,
      rows,
      stops,
      cells: placed.map((p) => ({
        x: gutter + p.col * unit,
        y: top + p.row * r.row,
        width: p.span * unit,
        height: p.rows * r.row,
      })),
      font,
      ruler,
    };
    grids.set(node, g);
    return g;
  }

  function fitted(g: GridLayout, width: number): { unit: number; cells: Rect[] } {
    const unit = Math.max(g.unit, (width - g.left) / g.columns);
    const k = g.unit > 0 ? unit / g.unit : 1;
    return {
      unit,
      cells: g.cells.map((c) => ({ ...c, x: g.left + (c.x - g.left) * k, width: c.width * k })),
    };
  }

  function tabbed(text: string, g: GridLayout, x: number, y: number, muted: boolean): TextLine[] {
    return text
      .split("\t")
      .map((t, k) =>
        textAt(t, x + shapes.record.cellPad + (g.stops[k] ?? 0), y, g.font, muted || k > 0),
      );
  }

  function member(node: Node): { rect: Rect; lines: TextLine[] } {
    const cached = memberRects.get(node);
    if (cached) return cached;
    const place = node.membership;
    if (!place) throw new Error(`${node.id} is not a member.`);
    const outer = bounds(place.parent);
    const result =
      place.kind === "cell" ? cell(node, place.parent, outer) : mark(node, place, outer);
    memberRects.set(node, result);
    return result;
  }

  function cell(node: Node, record: Node, outer: Rect) {
    const g = grid(record);
    const r = fitted(g, outer.width).cells[record.members.indexOf(node)] ?? {
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    };
    const rect = { ...r, x: outer.x + r.x, y: outer.y + r.y };
    const cy = rect.y + rect.height / 2;
    const segs = node.label.split("\t");
    const centered = (record.options.columns ?? 1) > 1 && segs.length === 1;
    const lines = centered
      ? [textAt(node.label, rect.x + rect.width / 2, cy, g.font, false, "middle")]
      : tabbed(node.label, g, rect.x, cy, false);
    const need =
      (g.stops[segs.length - 1] ?? 0) +
      measure(segs[segs.length - 1] ?? "", g.font) +
      2 * shapes.record.cellPad;
    if (need > rect.width + 0.5)
      report(
        "TEXT_OVERFLOW",
        `${node.id}: "${node.label}" needs ${round(need)} units but its cell is ${round(rect.width)} wide. Shorten it, or give the record a larger width.`,
        [node.id],
      );
    return { rect, lines };
  }

  function mark(node: Node, place: Extract<Membership, { kind: "mark" }>, outer: Rect) {
    const text = place.parent;
    const c = measureNode(text);
    const font = textFont(text);
    const lh = font.size * m.lineHeight;
    const top = outer.y + outer.height / 2 - c.height / 2;
    const startOf = (width: number) =>
      text.options.mono ? outer.x : outer.x + (outer.width - width) / 2;
    const unmatched = (why: string) => {
      report("MARK_UNMATCHED", `${node.id}: ${why}`, [node.id]);
      return { rect: { x: outer.x, y: outer.y, width: 0, height: 0 }, lines: [] };
    };
    if ("lines" in place) {
      const [a, b] = typeof place.lines === "number" ? [place.lines, place.lines] : place.lines;
      if (a > b) return unmatched(`lines [${a}, ${b}] start after they end. Write [${b}, ${a}].`);
      const written = typeof place.lines === "number" ? `line ${a} is` : `lines [${a}, ${b}] are`;
      if (b > c.lines.length) return unmatched(`${written} not within 1–${c.lines.length}.`);
      const pad = shapes.mark.linesPad;
      const rect = {
        x: outer.x - pad,
        y: top + (a - 1) * lh,
        width: outer.width + 2 * pad,
        height: (b - a + 1) * lh,
      };
      const lines = c.lines
        .slice(a - 1, b)
        .map((l, i) => textAt(l.text, startOf(l.width), top + (a - 1 + i + 0.5) * lh, font));
      return { rect, lines };
    }
    const found = c.lines.flatMap((l, line) => {
      const at: Array<{ line: number; at: number }> = [];
      for (
        let i = l.text.indexOf(place.text);
        place.text && i >= 0;
        i = l.text.indexOf(place.text, i + 1)
      )
        at.push({ line, at: i });
      return at;
    });
    if (found.length > 1)
      return unmatched(
        `"${place.text}" occurs ${found.length} times. Mark a longer text, or whole lines.`,
      );
    const only = found[0];
    const line = only && c.lines[only.line];
    if (!only || !line)
      return unmatched(
        text.label.replace(/\s+/g, " ").includes(place.text)
          ? `"${place.text}" is split across wrapped lines. Break the lines with \\n, or mark whole lines.`
          : `"${place.text}" does not occur in ${text.id}. Mark text the label has.`,
      );
    const x = startOf(line.width) + measure(line.text.slice(0, only.at), font);
    const rect = { x, y: top + only.line * lh, width: measure(place.text, font), height: lh };
    return { rect, lines: [textAt(place.text, x, rect.y + lh / 2, font)] };
  }

  function recordLines(node: Node, rect: Rect) {
    const g = grid(node);
    const fit = fitted(g, rect.width);
    const lines: TextLine[] = [];
    let divider: number | undefined;
    const top = rect.y + g.top;
    const left = rect.x + g.left;
    const right = rect.x + rect.width;
    const across = (y: number): [Vec, Vec] => [
      { x: rect.x, y },
      { x: right, y },
    ];
    if (g.titleBand && (node.members.length || g.headerBand)) divider = rect.y + g.titleBand;
    const rules: Array<[Vec, Vec]> = [];
    if (node.options.header !== undefined) {
      const y = rect.y + g.titleBand;
      lines.push(...tabbed(node.options.header, g, left, y + g.headerBand / 2, true));
      rules.push(across(y + g.headerBand));
    }
    for (const p of fit.cells) {
      const x = rect.x + p.x;
      const y = rect.y + p.y;
      if (p.x + p.width < rect.width - 0.5)
        rules.push([
          { x: x + p.width, y },
          { x: x + p.width, y: y + p.height },
        ]);
      if (p.y + p.height < g.height - 0.5)
        rules.push([
          { x, y: y + p.height },
          { x: x + p.width, y: y + p.height },
        ]);
    }
    const label = (text: string, x: number, y: number) =>
      text ? [textAt(text, x, y, fonts.ruler, true, "middle")] : [];
    g.ruler.top.forEach((t, k) => {
      lines.push(...label(t, left + (k + 0.5) * fit.unit, top - shapes.record.ruler / 2));
    });
    g.ruler.left.forEach((t, r) => {
      lines.push(...label(t, rect.x + g.left / 2, top + (r + 0.5) * shapes.record.row));
    });
    if (g.ruler.top.length)
      rules.push([
        { x: left, y: top },
        { x: right, y: top },
      ]);
    if (g.ruler.left.length)
      rules.push([
        { x: left, y: top },
        { x: left, y: rect.y + rect.height },
      ]);
    return { lines, rules, ...(divider !== undefined ? { divider } : {}) };
  }

  function cellSide(cell: Node, rect: Rect, toward: Vec): Vec {
    const outline = outlineSides(cell, rect);
    return anchorOf(rect, sideToward(rect, toward, outline.length ? outline : undefined));
  }

  function outlineSides(cell: Node, rect: Rect): Side[] {
    const record = cell.membership?.parent;
    const outer = record ? bounds(record) : rect;
    const bandAbove = record ? grid(record).top > 0 : false;
    const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
    const sides: Array<[Side, boolean]> = [
      ["left", near(rect.x, outer.x)],
      ["right", near(rect.x + rect.width, outer.x + outer.width)],
      ["top", !bandAbove && near(rect.y, outer.y)],
      ["bottom", near(rect.y + rect.height, outer.y + outer.height)],
    ];
    return sides.filter(([, out]) => out).map(([side]) => side);
  }

  return { grid, member, recordLines, cellSide };
}

/**
 * A ruler's label for column or row `i`: its function's text or number. A function that throws
 * or gives anything else is reported, and the label is empty; the record reports its first one.
 */
function rulerLabel(
  node: Node,
  side: "top" | "left",
  label: (i: number) => unknown,
  i: number,
  report: Report,
): string {
  const track = side === "top" ? "column" : "row";
  const fail = (what: string) => {
    report(
      "INVALID_ARGUMENT",
      `record ${node.id}: ruler.${side} gives no label for ${track} ${i}: it ${what}. A ruler label is text or a number, so the label is empty.`,
      [node.id],
      `ruler.${side}`,
    );
    return "";
  };
  let value: unknown;
  try {
    value = label(i);
  } catch (error) {
    return fail(`threw "${error instanceof Error ? error.message : String(error)}"`);
  }
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return fail(`returned ${quote(value)}`);
}

/**
 * The fix for column labels that run into each other: the labels to skip, or the width that fits
 * them all, from the widest label, the gap between labels, and the column width `unit`.
 */
function rulerCrowded(
  id: string,
  shown: Array<{ w: number }>,
  unit: number,
  columns: number,
  gutter: number,
  gap: number,
): string {
  const need = Math.max(...shown.map((s) => s.w)) + gap;
  const width = Math.ceil(gutter + columns * need);
  if (unit <= 0)
    return `${id}: its width leaves no room for columns beside the ruler of ${round(gutter)}. Set width to at least ${width}.`;
  const skip = Math.ceil(need / unit);
  const teen = skip % 100 >= 11 && skip % 100 <= 13;
  const nth = `${skip}${teen ? "th" : (["th", "st", "nd", "rd"][skip % 10] ?? "th")}`;
  return `${id}: the column labels need ${round(need)} each, and columns are ${round(unit)} wide. Show every ${nth} label, such as (i) => (i % ${skip} ? "" : i), or set width to at least ${width}.`;
}
