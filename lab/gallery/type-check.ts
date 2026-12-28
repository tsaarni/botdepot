/** `checkTypes`: checks a mockup, which the project's own type check does not cover. */
import { globSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { copiesOf } from "./replaced-files.ts";

const root = path.join(import.meta.dirname, "../..");

/**
 * Fails with the compiler's messages when `file`, or a file in its folder of copies, has type errors.
 * Errors in what they import do not count.
 */
export function checkTypes(file: string): void {
  const { config } = ts.readConfigFile(path.join(root, "tsconfig.json"), ts.sys.readFile);
  const { options, fileNames } = ts.parseJsonConfigFileContent(config, ts.sys, root);
  // The declarations tell what modules such as icons are.
  const declarations = fileNames.filter((name) => name.endsWith(".d.ts"));
  const copies = copiesOf(file);
  const checked = [
    path.resolve(file),
    ...globSync("**/*.{ts,tsx}", { cwd: copies }).map((copy) => path.join(copies, copy)),
  ];
  // With `rootDirs`, the imports of a copy lead to the other copies and to the project.
  const program = ts.createProgram([...checked, ...declarations], {
    ...options,
    rootDirs: [copies, root],
  });
  const problems = checked.flatMap((name) => {
    const source = program.getSourceFile(name);
    if (!source) throw new Error(`There is no file ${name}`);
    return [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)];
  });
  if (problems.length)
    throw new Error(
      `${file} has type errors:\n${ts.formatDiagnostics(problems, {
        getCurrentDirectory: () => root,
        getCanonicalFileName: (name) => name,
        getNewLine: () => "\n",
      })}`,
    );
}
