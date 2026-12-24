/** `botdepot export`: exports documents of the current directory without a session or a running server. */
import { readOption } from "../../protocol/cli-option.ts";
import { LocalFileProvider } from "../base/local-file-provider.ts";
import { type ExportRequest, exportDocuments } from "./export-documents.ts";

const USAGE =
  "Usage: botdepot export <directory, or files> -o <file.html or folder> [--title <title>]";

export function parseExportArgs(argv: readonly string[]): ExportRequest {
  const paths: string[] = [];
  let output: string | undefined;
  let title: string | undefined;
  // `-o` is short for `--output`.
  const args = argv.map((arg) => (arg === "-o" ? "--output" : arg));
  for (let i = 0; i < args.length; ) {
    const outputOption = readOption(args, i, "output");
    const titleOption = readOption(args, i, "title");
    const arg = args[i] as string;
    if (outputOption) output = outputOption.value;
    else if (titleOption) title = titleOption.value;
    else if (arg.startsWith("-")) throw new Error(`Unknown option: ${arg}\n${USAGE}`);
    else paths.push(arg);
    i = (outputOption ?? titleOption)?.next ?? i + 1;
  }
  if (!paths.length || !output) throw new Error(USAGE);
  return { paths, output, ...(title ? { title } : {}) };
}

/** Prints the report. The process exits with 1 when something does not show as written. */
export async function runExport(argv: readonly string[]): Promise<void> {
  const request = parseExportArgs(argv);
  const provider = new LocalFileProvider(process.cwd());
  const { text, hasErrors } = await exportDocuments(request, { provider });
  console.log(text);
  if (hasErrors) process.exitCode = 1;
}
