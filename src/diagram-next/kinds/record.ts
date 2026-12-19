/**
 * Records: nodes whose rows or fields are members that edges attach to and steps focus. A record
 * is a table (rows with ` | ` columns) or a bit field / array (`columns` with `label:span` cells).
 */
import { type Kind, num } from "../context.ts";
import { fonts, layout } from "../style.ts";
import { slug } from "../text.ts";
import type { Box, Scene, Shape, TextLine } from "../types.ts";

const { pad, rowH, colGap, titleH, rulerH, gutterW } = layout.record;

export const recordKind: Kind = {
  options: ["title", "header", "columns", "ruler", "mono", "width", "id"],
  build(id, spec, ctx) {
    const rows = Array.isArray(spec.record) ? spec.record.map(String) : [];
    if (!rows.length) ctx.error("record", `${id}: "record" is an array of row strings.`, [id]);
    const columns = num(spec.columns, 1);
    const style = { ...fonts.small, mono: spec.mono === true };
    const title = typeof spec.title === "string" ? spec.title : id;
    const titleStyle = { ...fonts.label, mono: spec.mono === true };
    const titleW = ctx.ts.width(title, titleStyle) + 2 * pad.x;
    const ruler = ctx.object(spec.ruler, `${id}.ruler`) ?? {};
    const top = ctx.object(ruler.top, `${id}.ruler.top`);
    const left = ctx.object(ruler.left, `${id}.ruler.left`);
    const every = top ? ctx.positive(top, "every", 1, `${id}.ruler.top`, true) : 1;
    const step = num(left?.step, 1);
    const leftW = left ? gutterW : 0;
    const topH = top ? rulerH : 0;

    // Cells as [label, col, row, cols, rows] on a grid of `columns` units.
    interface Cell {
      label: string;
      parts: string[];
      c: number;
      r: number;
      cs: number;
      rs: number;
    }
    const cells: Cell[] = [];
    let c = 0;
    let r = 0;
    // In a bit field or array, ` | ` separates fields within a row string, as columns in a table.
    for (const row of columns > 1 ? rows.flatMap((r) => r.split(" | ")) : rows) {
      const m = columns > 1 ? /^(.*?):(\d+)$/.exec(row) : null;
      const label = m ? (m[1] as string).trim() : row;
      let span = m ? Number(m[2]) : 1;
      if (span < 1) {
        ctx.error("record", `${id}: "${row}" spans no bits; a field is "name:n", n >= 1.`, [id]);
        span = 1;
      }
      if (span > columns && c === 0 && span % columns === 0) {
        cells.push({ label, parts: [label], c: 0, r, cs: columns, rs: span / columns });
        r += span / columns;
        continue;
      }
      if (c + span > columns) {
        ctx.warn(
          "field-split",
          `${id}: "${label}" (${span}) does not fit the ${columns - c} bits left in row ${r + 1}. Split it into two fields.`,
          [id],
        );
        [c, r] = [0, r + 1];
      }
      cells.push({
        label,
        parts: label.split(" | ").map((p) => p.trim()),
        c,
        r,
        cs: Math.min(span, columns),
        rs: 1,
      });
      c += span;
      if (c >= columns) [c, r] = [0, r + 1];
    }
    const nRows = r + (c > 0 ? 1 : 0);

    // Table columns line up across rows and the header.
    const header =
      typeof spec.header === "string" ? spec.header.split(" | ").map((p) => p.trim()) : undefined;
    const partW: number[] = [];
    for (const parts of [...cells.map((x) => x.parts), ...(header ? [header] : [])])
      parts.forEach((p, i) => {
        partW[i] = Math.max(partW[i] ?? 0, ctx.ts.width(p, style));
      });
    const tableW =
      partW.reduce((a, b) => a + b, 0) + colGap * Math.max(0, partW.length - 1) + 2 * pad.x;
    const unit =
      columns > 1
        ? Math.max(9, ...cells.map((x) => (ctx.ts.width(x.label, style) + 2 * pad.x) / x.cs))
        : 0;
    const bodyW = Math.max(
      columns > 1 ? unit * columns : tableW,
      titleW - leftW,
      num(spec.width, 0),
      columns > 1 ? 0 : 140,
    );
    const unitW = columns > 1 ? bodyW / columns : bodyW;
    const headH = header ? rowH : 0;
    const w = leftW + bodyW;
    const h = titleH + topH + headH + nRows * rowH;

    // Member ids: a repeated name, such as "reserved", gets `-2`, `-3`.
    const used = new Set<string>();
    const memberIds = cells.map((cell) => {
      const base = `${id}.${slug(cell.parts[0] ?? cell.label)}`;
      let mid = base;
      for (let k = 2; used.has(mid); k++) mid = `${base}-${k}`;
      used.add(mid);
      return mid;
    });
    const box: Box = {
      w,
      h,
      ids: [id, ...memberIds],
      place(scene: Scene, x: number, y: number) {
        // One rounded card: the title row, the top ruler, the header, then the rows. A left
        // ruler takes a gutter inside the card. Members are fills; the card draws the rules.
        const bx = x + leftW;
        const cellsTop = y + titleH + topH + headH;
        const bottom = y + h;
        const lines: TextLine[] = [{ text: title, x: x + w / 2, y: y + titleH / 2, ...titleStyle }];
        const headY = y + titleH + topH + rowH / 2;
        if (header)
          lines.push(...partsLines(header, bx + pad.x, headY, partW, { ...style, muted: true }));
        const rules = [`M${x} ${y + titleH}h${w}`];
        if (header || top) rules.push(`M${bx} ${cellsTop}h${bodyW}`);
        if (leftW) rules.push(`M${bx} ${y + titleH + topH}V${bottom}`);
        for (const cell of columns > 1 ? cells : []) {
          const cx1 = bx + (cell.c + cell.cs) * unitW;
          const cy1 = cellsTop + (cell.r + cell.rs) * rowH;
          if (cell.c + cell.cs < columns) rules.push(`M${cx1} ${cy1 - cell.rs * rowH}V${cy1}`);
          if (cell.r + cell.rs < nRows) rules.push(`M${cx1 - cell.cs * unitW} ${cy1}H${cx1}`);
        }
        if (columns === 1)
          for (let i = 1; i < nRows; i++) rules.push(`M${x} ${cellsTop + i * rowH}h${w}`);
        scene.shapes.push({
          id,
          kind: "record",
          rect: { x, y, w, h },
          lines,
          rules: rules.join(""),
          ...ctx.style(spec, id),
        });
        cells.forEach((cell, i) => {
          const mid = memberIds[i] as string;
          ctx.ids.set(mid, "member");
          const rect = {
            x: bx + cell.c * unitW,
            y: cellsTop + cell.r * rowH,
            w: cell.cs * unitW,
            h: cell.rs * rowH,
          };
          const cy = rect.y + rect.h / 2;
          const opts = ctx.options(mid);
          scene.shapes.push({
            id: mid,
            kind: "cell",
            rect,
            parent: id,
            lines:
              columns > 1
                ? [{ text: cell.label, x: rect.x + rect.w / 2, y: cy, ...style }]
                : partsLines(cell.parts, rect.x + pad.x, cy, partW, style),
            ...(columns === 1 && { sides: ["left", "right"] as Shape["sides"] }),
            ...ctx.style({ category: spec.category, ...opts }, mid),
            ...(typeof opts.pin === "number" && { pin: opts.pin }),
          });
        });
        const tick = (n: number, tx: number, ty: number) =>
          scene.texts.push({ text: String(n), x: tx, y: ty, ...fonts.tick, muted: true });
        for (let i = 0; top && i < columns; i += every)
          tick(
            top.from === "msb" ? columns - 1 - i : i,
            bx + (i + 0.5) * unitW,
            y + titleH + rulerH / 2 + 1,
          );
        for (let i = 0; left && i < nRows; i++)
          tick(i * step, x + leftW / 2, cellsTop + (i + 0.5) * rowH);
      },
    };
    return box;
  },
};

function partsLines(
  parts: string[],
  x: number,
  y: number,
  widths: number[],
  style: { size: number; weight: number; mono?: boolean; muted?: boolean },
): TextLine[] {
  let at = x;
  return parts.map((text, i) => {
    const line = { text, x: at, y, ...style, start: true };
    at += (widths[i] ?? 0) + colGap;
    return line;
  });
}
