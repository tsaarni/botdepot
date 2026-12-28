/** Where a run saves what it made: `.cache/lab/evals/<name>/<time>/`, which is not in Git. */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { labDir } from "../../save.ts";

export class RunFolder {
  /** Final after `make`: a run that started at the same moment may have the name. */
  dir: string;
  /** Whether the folder exists. */
  isUsed = false;

  constructor(name: string) {
    const time = new Date().toISOString().replace(/[:.]/g, "-");
    this.dir = path.join(process.cwd(), labDir, "evals", name, time);
  }

  /** Saves a file, in folders that it makes, and returns `file`, for a link in the report. */
  save(file: string, data: string | Uint8Array): string {
    this.make();
    const target = path.join(this.dir, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, data);
    return file;
  }

  /**
   * Makes the folder unless this run already has, under another name when a run beside this one has
   * it. `save` does it too; call it before putting something else into `dir`.
   */
  make() {
    const wanted = this.dir;
    mkdirSync(path.dirname(wanted), { recursive: true });
    for (let i = 2; !this.isUsed; i++)
      try {
        mkdirSync(this.dir);
        this.isUsed = true;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
        this.dir = `${wanted}-${i}`;
      }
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
