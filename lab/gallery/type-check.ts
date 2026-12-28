/** `checkTypes`: checks one file that the project's own type check does not cover. */
import path from "node:path";
import ts from "typescript";

const root = path.join(import.meta.dirname, "../..");

/** Fails with the compiler's messages when `file` has type errors. Errors in what it imports do not count. */
export function checkTypes(file: string): void {
  const { config } = ts.readConfigFile(path.join(root, "tsconfig.json"), ts.sys.readFile);
  const { options, fileNames } = ts.parseJsonConfigFileContent(config, ts.sys, root);
  // The declarations tell what modules such as icons are.
  const declarations = fileNames.filter((name) => name.endsWith(".d.ts"));
  const program = ts.createProgram([path.resolve(file), ...declarations], options);
  const source = program.getSourceFile(path.resolve(file));
  if (!source) throw new Error(`There is no file ${file}`);
  const problems = [
    ...program.getSyntacticDiagnostics(source),
    ...program.getSemanticDiagnostics(source),
  ];
  if (problems.length)
    throw new Error(
      `${file} has type errors:\n${ts.formatDiagnostics(problems, {
        getCurrentDirectory: () => root,
        getCanonicalFileName: (name) => name,
        getNewLine: () => "\n",
      })}`,
    );
}
