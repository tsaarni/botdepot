/** Where a run saves what it made: `.cache/evals/<name>/<time>/`, which is not in Git. */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export class RunFolder {
  readonly dir: string;
  /** Whether anything was saved. The folder does not exist before. */
  isUsed = false;

  constructor(name: string) {
    const time = new Date().toISOString().replace(/[:.]/g, "-");
    this.dir = path.join(process.cwd(), ".cache", "evals", name, time);
  }

  /** Saves a file, in folders that it makes, and returns `file`, for a link in the report. */
  save(file: string, data: string | Uint8Array): string {
    const target = path.join(this.dir, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, data);
    this.isUsed = true;
    return file;
  }

  /** Saves what every run ends with: `report.mdx` to read, and `summary.json` to compare. */
  finish(report: string, summary: unknown) {
    this.save("report.mdx", `${report.trim()}\n`);
    this.save("summary.json", `${JSON.stringify(summary, null, 2)}\n`);
  }
}

/** `text` as part of a file name. */
export const fileName = (text: string) => text.replace(/[^a-zA-Z0-9._-]+/g, "_");

/** Text of a model as Markdown without tags or expressions, for a report. */
export const plain = (text: string) => text.replace(/</g, "&lt;").replace(/([{}])/g, "\\$1");
