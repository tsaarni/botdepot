/** Which documents an export has, in what order and sections: from `site.yaml`, or else from the directory. */
import path from "node:path";
import { parse as parseYaml } from "yaml";
import type { ArtifactDiagnostic } from "../../protocol/ws-ui.ts";
import { HostFsError } from "../../shared/host-fs.ts";
import type { SessionFileProvider } from "../base/host-rpc.ts";
import { isDocumentPath } from "./document-check.ts";

/** The optional file that describes a site, in the directory that is exported. */
export const SITE_FILE = "site.yaml";

/** Pages that the menu lists together. */
export interface SiteSection {
  /** Absent for pages outside a section. */
  title?: string;
  /** Documents as paths from the root, with `/`. */
  documents: string[];
}

export interface SitePlan {
  /** Absolute path of the directory that the documents' paths start from. */
  root: string;
  /** From `site.yaml`, else the name of the root; empty for `/`. */
  title: string;
  /** The language of the pages, such as `en` or `pt-BR`. */
  lang: string;
  /** Where the site will be on the web, with a `/` at its end. */
  url?: string;
  /** Web address of the repository, without a `/` at its end, for links to source files. */
  repository?: string;
  /** Every document once, in the order of the pages. */
  sections: SiteSection[];
  /** What is wrong with `site.yaml`. The export goes on without what it is about. */
  problems: ArtifactDiagnostic[];
}

const DEFAULT_LANG = "en";

/** `written` without a query and with a `/` at its end, or undefined when it is no web address. */
function siteUrl(written: string): string | undefined {
  if (!/^https?:\/\//i.test(written) || !URL.canParse(written)) return undefined;
  const { origin, pathname } = new URL(written);
  return origin + pathname.replace(/\/*$/, "/");
}

const text = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value).trim() : "";

/**
 * The site of the directory `root`, an absolute path. Directories and files whose name starts with
 * a dot, `node_modules`, and the directory `except` are no part of it. Throws when `site.yaml`
 * cannot be read as YAML, and when the directory has no documents.
 */
export async function planDirectory(
  provider: SessionFileProvider,
  root: string,
  except?: string,
): Promise<SitePlan> {
  const problems: ArtifactDiagnostic[] = [];
  const report = (severity: ArtifactDiagnostic["severity"], message: string) =>
    problems.push({ severity, code: "SITE", message });
  const found = await findDocuments(provider, root, except);
  const config = await readSiteFile(provider, root);
  for (const key of Object.keys(config))
    if (!["title", "lang", "url", "repository", "nav"].includes(key))
      report("warning", `${SITE_FILE} has \`${key}\`, which is no setting.`);

  const repository = text(config.repository);
  const isAddress = /^https?:\/\/[^/\s]+\/\S+$/i.test(repository);
  if (repository && !isAddress)
    report(
      "error",
      `\`repository\` in ${SITE_FILE} must be a web address such as https://github.com/owner/repo.`,
    );

  const url = siteUrl(text(config.url));
  if (text(config.url) && !url)
    report(
      "error",
      `\`url\` in ${SITE_FILE} must be a web address such as https://docs.example.com/.`,
    );
  const lang = text(config.lang) || DEFAULT_LANG;
  const isLang = /^[a-z]{2,8}(-[a-z\d]{1,8})*$/i.test(lang);
  if (!isLang)
    report("error", `\`lang\` in ${SITE_FILE} must be a language code such as en or pt-BR.`);

  const sections =
    config.nav === undefined || config.nav === null
      ? defaultSections(found)
      : navSections(config.nav, found, report);
  if (!sections.some(({ documents }) => documents.length))
    throw new Error(
      found.length
        ? `\`nav\` in ${SITE_FILE} names no .md or .mdx file of ${root}.`
        : `${root} has no .md or .mdx files to export.`,
    );
  return {
    root,
    title: text(config.title) || path.posix.basename(root),
    lang: isLang ? lang : DEFAULT_LANG,
    ...(url && { url }),
    ...(isAddress && { repository: repository.replace(/\/+$|\.git\/*$/g, "") }),
    sections,
    problems,
  };
}

/** The site of single files, as absolute paths, in the order given. */
export function planFiles(files: readonly string[]): SitePlan {
  const unique = [...new Set(files)];
  let root = path.posix.dirname(unique[0] ?? "/");
  const inside = (file: string) => root === "/" || file.startsWith(`${root}/`);
  while (!unique.every(inside)) root = path.posix.dirname(root);
  return {
    root,
    title: path.posix.basename(root),
    lang: DEFAULT_LANG,
    sections: [{ documents: unique.map((file) => path.posix.relative(root, file)) }],
    problems: [],
  };
}

async function readSiteFile(
  provider: SessionFileProvider,
  root: string,
): Promise<Record<string, unknown>> {
  let data: Uint8Array;
  try {
    ({ data } = await provider.read(path.posix.join(root, SITE_FILE)));
  } catch (err) {
    if (err instanceof HostFsError && err.code === "ENOENT") return {};
    throw err;
  }
  let config: unknown;
  try {
    config = parseYaml(Buffer.from(data).toString("utf8"));
  } catch (err) {
    throw new Error(`${SITE_FILE}: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (config === null || config === undefined) return {};
  if (typeof config !== "object" || Array.isArray(config))
    throw new Error(`${SITE_FILE} must hold settings, such as \`title: My site\`.`);
  return config as Record<string, unknown>;
}

async function findDocuments(
  provider: SessionFileProvider,
  root: string,
  except: string | undefined,
): Promise<string[]> {
  const found: string[] = [];
  const visit = async (dir: string): Promise<void> => {
    const { entries } = await provider.readdir(path.posix.join(root, dir));
    for (const { name, isDirectory } of entries) {
      const file = path.posix.join(dir, name);
      if (name.startsWith(".") || name === "node_modules") continue;
      if (path.posix.join(root, file) === except) continue;
      if (!isDirectory) {
        if (isDocumentPath(name)) found.push(file);
        // A link to a directory above it would never end.
      } else if (file.split("/").length <= 20) await visit(file);
    }
  };
  await visit("");
  return found;
}

/** The document that stands for its directory: `index`, or else `README`. 0 for the first, 2 for none. */
export function indexRank(file: string): number {
  const name = path.posix.basename(file, path.posix.extname(file)).toLowerCase();
  return name === "index" ? 0 : name === "readme" ? 1 : 2;
}

/** The pages of the root first, then a section for each directory, each with its index first. */
function defaultSections(found: readonly string[]): SiteSection[] {
  const compare = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });
  const byDirectory = new Map<string, string[]>();
  for (const file of found) {
    const dir = path.posix.dirname(file);
    byDirectory.set(dir, [...(byDirectory.get(dir) ?? []), file]);
  }
  return [...byDirectory]
    .sort(([a], [b]) => (a === "." ? -1 : b === "." ? 1 : compare(a, b)))
    .map(([dir, documents]) => ({
      ...(dir !== "." && { title: dir }),
      documents: documents.sort((a, b) => indexRank(a) - indexRank(b) || compare(a, b)),
    }));
}

function navSections(
  nav: unknown,
  found: readonly string[],
  report: (severity: ArtifactDiagnostic["severity"], message: string) => void,
): SiteSection[] {
  const sections: SiteSection[] = [];
  const listed = new Set<string>();
  const add = (section: SiteSection, item: unknown) => {
    if (!text(item)) {
      report("error", `\`nav\` takes paths, and sections as \`- Title:\` with a list of paths.`);
      return;
    }
    const file = path.posix.normalize(text(item));
    if (!found.includes(file)) {
      report(
        "error",
        `\`nav\` names ${text(item)}, which is no .md or .mdx file in the directory.`,
      );
    } else if (listed.has(file)) {
      report("warning", `\`nav\` names ${file} twice. The first place counts.`);
    } else {
      listed.add(file);
      section.documents.push(file);
    }
  };
  for (const item of Array.isArray(nav) ? nav : [nav]) {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      for (const [title, items] of Object.entries(item)) {
        const section: SiteSection = { title, documents: [] };
        sections.push(section);
        for (const file of Array.isArray(items) ? items : [items]) add(section, file);
      }
      continue;
    }
    let last = sections.at(-1);
    if (!last || last.title !== undefined) {
      last = { documents: [] };
      sections.push(last);
    }
    add(last, item);
  }
  const left = found.filter((file) => !listed.has(file));
  if (left.length)
    report("warning", `\`nav\` leaves out ${left.join(", ")}, so the export has no page for them.`);
  return sections.filter(({ documents }) => documents.length);
}
