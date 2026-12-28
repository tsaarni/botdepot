/** `save`: keeps what a script made in `.cache/lab/`, which is not in Git. */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export const labDir = path.join(".cache", "lab");

/**
 * Saves `data` at `file`, which is in `labDir` unless it is absolute, and prints where.
 * Returns the absolute path, such as for the tool `submit_file`.
 */
export function save(file: string, data: string | Uint8Array): string {
  const target = path.resolve(labDir, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, data);
  console.log(`Saved ${path.relative(process.cwd(), target)}`);
  return target;
}
