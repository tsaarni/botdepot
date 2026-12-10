/** CSV and TSV parsing, and their rendering as a Markdown table for the file viewer's preview. */

/** Rows shown in a table preview; the source view still has every line. */
export const MAX_TABLE_ROWS = 1000;

/**
 * Split delimited text into rows of fields (RFC 4180): fields may be quoted with `"`, a doubled
 * `""` is a literal quote, and quoted fields may hold the delimiter or line breaks. A final
 * empty line is dropped.
 */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 2;
        continue;
      }
      if (ch === '"') quoted = false;
      else field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && field === "") {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
    } else {
      field += ch;
    }
    i += 1;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Escape a field so Markdown shows it as plain text inside one table cell. */
function markdownCell(field: string): string {
  return field
    .replace(/\s*[\r\n]+\s*/g, " ")
    .replace(/[\\`*_[\]<>|#~$&!]/g, "\\$&")
    .trim();
}

/**
 * A GFM table of the delimited text, with the first row as the header, padded to the widest
 * row. Past `MAX_TABLE_ROWS` data rows, a note follows the table. Empty text gives "".
 */
export function delimitedToMarkdown(text: string, delimiter: string): string {
  const rows = parseDelimited(text, delimiter);
  if (rows.length === 0) return "";
  const width = Math.max(...rows.map((r) => r.length));
  const line = (row: string[]) =>
    `| ${Array.from({ length: width }, (_, i) => markdownCell(row[i] ?? "")).join(" | ")} |`;
  const [header, ...body] = rows;
  const shown = body.slice(0, MAX_TABLE_ROWS);
  const table = [line(header), `|${" --- |".repeat(width)}`, ...shown.map(line)].join("\n");
  if (body.length <= MAX_TABLE_ROWS) return table;
  return `${table}\n\nShowing the first ${MAX_TABLE_ROWS} of ${body.length} rows. Switch to **Source** for all of them.`;
}
