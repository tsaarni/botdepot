/**
 * Chart columns from data tables: the shared x axis, joined from each table's x column, and any
 * column of a table as values on it: null for an empty cell, a gap; undefined where the table has
 * no row for an x value.
 */
import { readX, type XAxis } from "../axis.ts";
import type { Context } from "../context.ts";
import { type Cell, parseTable, type Table } from "../data.ts";
import { chartLimits } from "../style.ts";

export interface ChartColumns {
  axis: XAxis;
  /** Column `name` of the table `ref` names, one value per x value; reports a missing column or a cell that is no number. */
  column(ref: string, name: string, id: string): Array<number | null | undefined>;
}

interface Read {
  table: Table;
  /** The row of each x value the table has: by position, or by name for categories. */
  rowOf: Map<number | string, number>;
}

/**
 * Read the tables `refs` name through `ctx.lookups.data` and join them on their column `xName`.
 * Undefined, with the problems reported, when a table cannot be read or its x column is no x.
 */
export function chartColumns(
  chart: string,
  xName: string,
  refs: string[],
  ctx: Context,
): ChartColumns | undefined {
  if (!refs.length) {
    ctx.error(
      "chart-data",
      `${chart}: "x" names column "${xName}", but no "data" names a table. Add "data": "artifact:<id>" beside "chart".`,
      [chart],
    );
    return undefined;
  }
  if (refs.length > chartLimits.tables) {
    ctx.error("chart-data", `${chart} reads ${refs.length} tables, over ${chartLimits.tables}.`, [
      chart,
    ]);
    return undefined;
  }
  const tables: Array<{ ref: string; table: Table; axis: XAxis }> = [];
  for (const ref of refs) {
    const where = `${chart}: data "${ref}"`;
    const got = ctx.lookups.data?.(ref) ?? { error: "cannot be read here." };
    const table = "error" in got ? got.error : parseTable(got.text);
    if (typeof table === "string") {
      ctx.error("chart-data", `${where} ${table}`, [chart]);
      continue;
    }
    const cells = table.columns.get(xName);
    const axis = cells ? readX(cells) : `has no column "${xName}".${columnHint(xName, table, ctx)}`;
    if (typeof axis === "string") {
      ctx.error("chart-data", `${where}${cells ? `, column "${xName}":` : ""} ${axis}`, [chart]);
      continue;
    }
    tables.push({ ref, table, axis });
  }
  if (tables.length < refs.length) return undefined;
  const kinds = [...new Set(tables.map((t) => t.axis.kind))];
  if (kinds.length > 1) {
    ctx.error("chart-data", `${chart}: the x columns mix ${kinds.join(" and ")} values.`, [chart]);
    return undefined;
  }
  const keys = (a: XAxis) => (a.kind === "category" ? a.names : a.values);
  // The union of every table's x values, written as the tables write them, in order.
  const written = new Map<number | string, Cell>();
  for (const t of tables)
    keys(t.axis).forEach((k, i) => {
      if (!written.has(k)) written.set(k, t.table.columns.get(xName)?.[i] ?? null);
    });
  const order = [...written.keys()];
  if (kinds[0] !== "category") order.sort((a, b) => (a as number) - (b as number));
  const axis = readX(order.map((k) => written.get(k)));
  if (typeof axis === "string") {
    ctx.error("chart-data", `${chart}: the joined x columns: ${axis}`, [chart]);
    return undefined;
  }
  const byRef = new Map<string, Read>(
    tables.map((t) => [
      t.ref,
      { table: t.table, rowOf: new Map(keys(t.axis).map((k, row) => [k, row])) },
    ]),
  );
  const xKeys = keys(axis);
  return {
    axis,
    column(ref, name, id) {
      const read = byRef.get(ref) as Read;
      const cells = read.table.columns.get(name);
      if (!cells) {
        const hint = columnHint(name, read.table, ctx);
        ctx.error("chart-data", `${id}: data "${ref}" has no column "${name}".${hint}`, [id]);
        return xKeys.map(() => null);
      }
      let bad: string | undefined;
      const values = xKeys.map((k) => {
        const row = read.rowOf.get(k);
        if (row === undefined) return undefined;
        const c = cells[row];
        if (c === null || c === undefined || typeof c === "number") return c ?? null;
        const n = Number(c.trim());
        if (!c.trim() || /^nan$/i.test(c.trim())) return null;
        if (Number.isFinite(n)) return n;
        bad ??= `row ${(row as number) + 1} holds ${JSON.stringify(c)}`;
        return null;
      });
      if (bad)
        ctx.error(
          "chart-value",
          `${id}: column "${name}" of data "${ref}": ${bad}; values are numbers, or empty for a gap.`,
          [id],
        );
      return values;
    },
  };
}

/** The closest column name to `name`, and the table's columns. */
function columnHint(name: string, table: Table, ctx: Context): string {
  const names = [...table.columns.keys()];
  const list = names
    .slice(0, 12)
    .map((n) => `"${n}"`)
    .join(", ");
  return `${ctx.near(name, names)} Its columns: ${list}${names.length > 12 ? ", ..." : ""}.`;
}
