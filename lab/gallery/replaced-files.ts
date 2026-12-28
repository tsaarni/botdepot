/** `replacedFiles`: lets a page of the lab use other files in place of the app's, which stay as they are. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

const root = path.join(import.meta.dirname, "../..");
/** What every page of the lab replaces, since a file has no address of its own for each session. */
const SAMPLE_ROUTE = path.join(import.meta.dirname, "sample-route.ts");
const REPLACED_ROUTE = "src/web/app/use-app-route.ts";

/** The folder with a mockup's copies of files, by their path from the project's root. */
export const copiesOf = (mockup: string) => path.resolve(mockup).replace(/\.tsx$/, "");

/**
 * Resolves each import of a file that has a copy in the folder `copies` to that copy. A copy keeps
 * the imports of the original: they lead to another copy when there is one, else to the project.
 */
export function replacedFiles(copies: string): Plugin {
  const isCopy = (file: string) => file.startsWith(copies + path.sep);
  /** The file that `source` means in `importer`; undefined when that is not a file of the project. */
  const resolve = (source: string, importer: string): string | undefined => {
    if (!/^\.\.?\//.test(source)) return undefined;
    const original = isCopy(importer) ? path.join(root, path.relative(copies, importer)) : importer;
    const target = path.resolve(path.dirname(original), source);
    const name = path.relative(root, target);
    const copy = path.join(copies, name);
    if (existsSync(copy)) return copy;
    if (name === path.normalize(REPLACED_ROUTE)) return SAMPLE_ROUTE;
    return isCopy(importer) ? target : undefined;
  };
  return {
    name: "botdepot-lab-replaced-files",
    enforce: "pre",
    resolveId: (source, importer) => (importer ? resolve(source, importer) : undefined),
    // StyleX finds the theme by the path in the import, so the code itself must have the right one.
    load(id) {
      if (!isCopy(id) || !/\.tsx?$/.test(id)) return undefined;
      return readFileSync(id, "utf8").replace(
        /(\bfrom\s+|\bimport\s+)"(\.\.?\/[^"]+)"/g,
        (whole, keyword: string, source: string) => {
          const target = resolve(source, id);
          if (!target) return whole;
          const relative = path.relative(path.dirname(id), target).replaceAll("\\", "/");
          return `${keyword}"${relative.startsWith(".") ? relative : `./${relative}`}"`;
        },
      );
    },
  };
}
