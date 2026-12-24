/** Exports documents of a host into a file or folder there, and reports on it, for the agent tool and `botdepot export`. */
import path from "node:path";
import type { ArtifactDiagnostic } from "../../protocol/ws-ui.ts";
import { HostFsError } from "../../shared/host-fs.ts";
import type { SessionFileProvider } from "../base/host-rpc.ts";
import { writeHostFiles } from "../base/host-write.ts";
import { formatDiagnostic, isDocumentPath } from "./document-check.ts";
import { type ExportedSite, exportSite } from "./site-export.ts";
import { planDirectory, planFiles, type SitePlan } from "./site-plan.ts";
import { oneFile, type SiteSizes, siteFolder } from "./site-writers.ts";

/** Lists the files of an export in its folder, which tells the folder from any other. */
export const EXPORT_LIST = ".botdepot-export.json";

export interface ExportRequest {
  /** `.md` and `.mdx` files, or one directory; relative to the session's directory or absolute. */
  paths: readonly string[];
  /** An `.html` file, or else a folder. */
  output: string;
  /** Names the site, or the document when there is only one. */
  title?: string;
}

export interface ExportReport {
  /** Where it went, its size by part, its problems, and the web addresses it loads. */
  text: string;
  /** Whether something does not show as written, or a file of the earlier export is still there. */
  hasErrors: boolean;
}

/**
 * Exports `paths` to `output`, both on the host of `provider`. An `.html` file is replaced. A
 * folder must be missing, empty, or hold an earlier export, whose files are replaced or deleted;
 * other files in it stay. Throws without changing anything when a document cannot be read or the
 * folder holds something else. Throws too when a file cannot be written, which leaves those before
 * it and all files of the earlier export.
 */
export async function exportDocuments(
  { paths, output, title }: ExportRequest,
  { provider, sessionId }: { provider: SessionFileProvider; sessionId?: string },
): Promise<ExportReport> {
  const isFile = /\.html?$/i.test(output);
  const target = await outputPlace(provider, output);
  if (isFile && target.isDirectory) throw new Error(`${output} is a directory.`);
  const earlier = isFile ? [] : await earlierExport(provider, output, target);

  const plan = await planSite(provider, paths, target.path);
  const documents = plan.sections.flatMap((section) => section.documents);
  const writer = isFile ? oneFile(documents) : siteFolder(documents, plan.url);
  const site = await exportSite(plan, writer, { title, sessionId, provider });
  const { files, sizes } = writer.write(site);

  const written = files.map((file) => file.path);
  const list = (listedPaths: readonly string[]) => ({
    path: path.posix.join(output, EXPORT_LIST),
    data: Buffer.from(`${JSON.stringify({ files: [...new Set(listedPaths)].sort() }, null, 2)}\n`),
  });
  await write(provider, [
    // First with the files of both, so that the export after an interrupted one knows them all.
    ...(isFile ? [] : [list([...earlier, ...written])]),
    ...files.map(({ path: file, data }) => ({ path: path.posix.join(output, file), data })),
  ]);
  const { sameName, unused } = leftovers(earlier, written);
  const { deleted, kept, failures } = await deleteFiles(provider, output, unused);
  if (!isFile) await write(provider, [list([...written, ...sameName, ...kept])]);

  const problems = [...site.problems, ...writer.problems];
  const count = documents.length === 1 ? "" : `, ${documents.length} pages,`;
  return {
    text: [
      `Exported "${site.title}"${count} to ${target.displayPath}`,
      formatSizes(sizes),
      ...formatProblems(problems, site),
      ...listed("Deleted files of the earlier export:", deleted),
      ...listed("Files of the earlier export that could not be deleted:", failures),
      ...listed(
        "Not deleted, since a new file has the same name apart from upper and lower case:",
        sameName,
      ),
      ...listed("The pages load from the web:", [
        ...new Set(site.pages.flatMap(({ remote }) => remote)),
      ]),
    ].join("\n"),
    hasErrors:
      failures.length > 0 ||
      [...problems, ...site.documents.flatMap((one) => one.problems)].some(
        ({ severity }) => severity === "error",
      ),
  };
}

const listed = (heading: string, lines: readonly string[]) =>
  lines.length ? ["", heading, ...lines.map((line) => `- ${line}`)] : [];

interface OutputPlace {
  /** Absolute, or as given while nothing is there. */
  path: string;
  displayPath: string;
  exists: boolean;
  isDirectory: boolean;
}

async function outputPlace(provider: SessionFileProvider, output: string): Promise<OutputPlace> {
  try {
    const { resolvedPath, displayPath, isDirectory } = await provider.stat(output);
    return { path: resolvedPath, displayPath, exists: true, isDirectory };
  } catch (err) {
    if (!(err instanceof HostFsError) || err.code !== "ENOENT") throw err;
    return { path: output, displayPath: output, exists: false, isDirectory: false };
  }
}

/** The files of the export in the folder `output`; none in a new or empty one. Throws for any other. */
async function earlierExport(
  provider: SessionFileProvider,
  output: string,
  { exists, isDirectory }: OutputPlace,
): Promise<string[]> {
  if (!exists) return [];
  if (!isDirectory)
    throw new Error(`${output} is a file. Name a folder, or a file ending in .html.`);
  const { entries } = await provider.readdir(output);
  if (!entries.length) return [];
  if (!entries.some(({ name }) => name === EXPORT_LIST))
    throw new Error(
      `${output} holds files that no export wrote. Name a new or empty folder, or one with an earlier export.`,
    );
  const { data } = await provider.read(path.posix.join(output, EXPORT_LIST));
  const files = listedFiles(Buffer.from(data).toString("utf8"));
  if (!files)
    throw new Error(
      `${path.posix.join(output, EXPORT_LIST)} is damaged, so the files of the earlier export are not known. Name another folder, or empty this one.`,
    );
  return files;
}

/** The paths in the text of an `EXPORT_LIST`, or undefined when it is damaged. */
function listedFiles(text: string): string[] | undefined {
  try {
    const files: unknown = JSON.parse(text)?.files;
    if (Array.isArray(files) && files.every((file) => typeof file === "string")) return files;
  } catch {
    // Not JSON.
  }
  return undefined;
}

/** Writes `files` in order, or throws at the first that cannot be written. */
async function write(
  provider: SessionFileProvider,
  files: readonly { path: string; data: Uint8Array }[],
): Promise<void> {
  const outcome = await writeHostFiles(provider, files);
  if (!outcome.ok) throw new Error(outcome.text);
}

/**
 * The files of the `earlier` export that the new one did not write. Those in `sameName` differ
 * from a new file only in case, so on many disks they are that file.
 */
function leftovers(earlier: readonly string[], written: readonly string[]) {
  const fold = (file: string) => path.posix.normalize(file).normalize("NFC").toLowerCase();
  const exact = new Set([...written, EXPORT_LIST]);
  const folded = new Set([...exact].map(fold));
  const left = earlier.filter((file) => !exact.has(file));
  return {
    sameName: left.filter((file) => folded.has(fold(file))),
    unused: left.filter((file) => !folded.has(fold(file))),
  };
}

/**
 * Deletes `files` below `root`. A file that is already gone counts as neither deleted nor failed.
 * `kept` has the failures that a later export can try again, `failures` all of them with reasons.
 */
async function deleteFiles(provider: SessionFileProvider, root: string, files: readonly string[]) {
  const deleted: string[] = [];
  const kept: string[] = [];
  const failures: string[] = [];
  for (const file of files) {
    try {
      await provider.remove(root, file);
      deleted.push(file);
    } catch (err) {
      const code = err instanceof HostFsError ? err.code : "";
      if (code === "ENOENT") continue;
      // The host refuses these paths, which no export wrote.
      if (code !== "BAD_REQUEST") kept.push(file);
      const reason =
        code === "METHOD_NOT_FOUND"
          ? "this host's `botdepot attach` cannot delete files. Restart it with the current version."
          : err instanceof Error
            ? err.message
            : String(err);
      failures.push(`${file}: ${reason}`);
    }
  }
  return { deleted, kept, failures };
}

async function planSite(
  provider: SessionFileProvider,
  paths: readonly string[],
  output: string,
): Promise<SitePlan> {
  const places = [];
  for (const given of paths) places.push({ given, stat: await provider.stat(given) });
  const directory = places.find(({ stat }) => stat.isDirectory);
  if (directory) {
    if (places.length > 1)
      throw new Error(`Name files, or one directory alone. ${directory.given} is a directory.`);
    return planDirectory(provider, directory.stat.resolvedPath, output);
  }
  const other = places.find(({ given }) => !isDocumentPath(given));
  if (other) throw new Error(`${other.given} is not a .md or .mdx file.`);
  return planFiles(places.map(({ stat }) => stat.resolvedPath));
}

function formatProblems(problems: readonly ArtifactDiagnostic[], site: ExportedSite): string[] {
  const ofSite = problems.map(({ severity, message, code }) => `${severity}: ${message} (${code})`);
  return [
    ...listed("Problems of the site:", ofSite),
    ...site.documents.flatMap(({ document, problems }) =>
      problems.length ? ["", `Problems in ${document}:`, ...problems.map(formatDiagnostic)] : [],
    ),
  ];
}

/** Sizes in one line, such as `Size 62.1 KB: pages 29.2 KB, styles 6.1 KB, Inter Variable 22.3 KB`. */
function formatSizes({
  pages,
  data,
  images,
  styles,
  fonts,
  scripts,
  search,
  total,
}: SiteSizes): string {
  const size = (bytes: number) => `${(bytes / 1000).toFixed(1)} KB`;
  // A family can have a file for each script.
  const families = new Map<string, number>();
  for (const { family, bytes } of fonts) families.set(family, (families.get(family) ?? 0) + bytes);
  const parts: [string, number][] = [
    ["pages", pages],
    ["data", data],
    ["images", images],
    ["styles", styles],
    ...families,
    ...scripts.map(({ name, bytes }): [string, number] => [`${name} script`, bytes]),
    ["search index", search],
  ];
  const shown = parts.filter(([, bytes]) => bytes > 0);
  return `Size ${size(total)}: ${shown.map(([name, bytes]) => `${name} ${size(bytes)}`).join(", ")}`;
}
