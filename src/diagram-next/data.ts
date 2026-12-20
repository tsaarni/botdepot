/**
 * Chart data from text: CSV, TSV, a JSON array of records, or JSON Lines, read into named
 * columns. Also finds the data a diagram source refers to, so a host can read it before compiling.
 */
import { parseSource } from "./source-json.ts";
import { chartLimits } from "./style.ts";

/** A cell as read: a number, text (times and names), or null for an empty or missing value. */
export type Cell = number | string | null;

/** A table's columns by name, each with one cell per row. */
export interface Table {
  columns: Map<string, Cell[]>;
  rows: number;
}

/** What a host gives for a data reference: the text, or why it could not read it. */
export type DataResult = { text: string } | { error: string };

/** Reads the text of a data reference for `loadData`; may reject, which reads as an error. */
export type ReadData = (ref: string) => Promise<DataResult>;

/**
 * Read a table, its format told from its text: `[` starts a JSON array of records, `{` JSON
 * Lines, a tab in the first line TSV, else CSV with a header row. Empty cells and `NaN` read as
 * null, and numbers in CSV and TSV as numbers. Returns a message when the text is no table.
 */
export function parseTable(text: string): Table | string {
  const t = text.replace(/^\uFEFF/, "").trimStart();
  if (t.startsWith("[") || t.startsWith("{")) {
    let records: unknown[];
    try {
      records = t.startsWith("[")
        ? JSON.parse(t)
        : t.split(/\r?\n/).flatMap((line) => (line.trim() ? [JSON.parse(line)] : []));
    } catch (err) {
      return `is no JSON: ${err instanceof Error ? err.message : String(err)}.`;
    }
    const bad = records.findIndex((r) => !r || typeof r !== "object" || Array.isArray(r));
    if (bad >= 0) return `record ${bad + 1} is no object; give one {"column": value} per row.`;
    return fromRecords(records as Array<Record<string, unknown>>);
  }
  const sep = t.slice(0, t.search(/\r?\n|$/)).includes("\t") ? "\t" : ",";
  const [header, ...rows] = splitDelimited(t, sep);
  if (!header || !rows.length) return "has no rows under its header row.";
  if (rows.length > chartLimits.rows)
    return `has ${rows.length} rows, over ${chartLimits.rows}. Aggregate it first.`;
  const names = header.map((h) => h.trim());
  return {
    columns: new Map(names.map((n, c) => [n, rows.map((r) => textCell(r[c]))])),
    rows: rows.length,
  };
}

function fromRecords(records: Array<Record<string, unknown>>): Table | string {
  if (!records.length) return "has no records.";
  if (records.length > chartLimits.rows)
    return `has ${records.length} records, over ${chartLimits.rows}. Aggregate it first.`;
  const names = [...new Set(records.flatMap((r) => Object.keys(r)))];
  const cell = (v: unknown): Cell =>
    v === null || v === undefined
      ? null
      : typeof v === "number" || typeof v === "string"
        ? v
        : JSON.stringify(v);
  return {
    columns: new Map(names.map((n) => [n, records.map((r) => cell(r[n]))])),
    rows: records.length,
  };
}

/** A CSV or TSV cell: null when empty or NaN, a number when it reads as one, else the text. */
function textCell(raw: string | undefined): Cell {
  const s = (raw ?? "").trim();
  if (!s || /^nan$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : s;
}

/** Rows of cells split at `sep`, with quoted cells that may hold the separator, quotes, or newlines. */
function splitDelimited(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      [row, cell] = [[], ""];
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.filter((r) => r.length > 1 || r[0]?.trim());
}

/**
 * The data references in a diagram source: what the series of each chart read. Empty when the
 * source does not parse.
 */
export function dataRefs(source: string): string[] {
  const doc = parseSource(source);
  if (typeof doc === "string") return [];
  const nodes = (doc as { nodes?: unknown })?.nodes;
  const all = Object.values(nodes && typeof nodes === "object" ? nodes : {}).flatMap(chartDataRefs);
  return [...new Set(all)];
}

/**
 * The data references the series of a chart node read: each series' own `data`, else its
 * panel's, else the chart's. Empty for a node that is no chart.
 */
export function chartDataRefs(node: unknown): string[] {
  const dataOf = (o: unknown, inherited: unknown) =>
    o && typeof o === "object" && "data" in o ? (o as { data?: unknown }).data : inherited;
  const chart = node && typeof node === "object" ? (node as { chart?: unknown }).chart : undefined;
  if (chart === undefined) return [];
  const refs = new Set<string>();
  for (const panel of Array.isArray(chart) ? chart : [chart]) {
    const pd = dataOf(panel, dataOf(node, undefined));
    const series = panel && typeof panel === "object" ? panel.series : undefined;
    for (const s of Object.values(series && typeof series === "object" ? series : {})) {
      const ref = dataOf(s, pd);
      if (typeof ref === "string") refs.add(ref);
    }
  }
  return [...refs];
}

/**
 * Read every data reference in `source` with `read`, for `Lookups.data`. A reference `read`
 * rejects on gives its error.
 */
export async function loadData(
  source: string,
  read: ReadData,
): Promise<(ref: string) => DataResult> {
  const results = new Map<string, DataResult>();
  for (const ref of dataRefs(source)) {
    try {
      results.set(ref, await read(ref));
    } catch (err) {
      results.set(ref, { error: err instanceof Error ? err.message : String(err) });
    }
  }
  return (ref) => results.get(ref) ?? { error: "was not read." };
}
