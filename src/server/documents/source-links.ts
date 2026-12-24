/** Links from an exported site to files of its repository on the web, as they are at a commit. */
import type { FileTarget } from "../../shared/file-links.ts";
import { HostFsError } from "../../shared/host-fs.ts";
import type { SessionFileProvider } from "../base/host-rpc.ts";
import type { FileLink } from "./document-embeds.ts";

/** The address of `target` on the web, or why it has none. */
export type SourceLinks = (target: FileTarget) => Promise<FileLink>;

/**
 * Links to `address`, the web address of the git repository that holds `document`. Without a
 * revision of its own, a link goes to the commit that is checked out. Throws a `HostFsError` when
 * `document` is in no repository.
 */
export async function sourceLinks(
  provider: SessionFileProvider,
  address: string,
  document: string,
): Promise<SourceLinks> {
  const { repository, commit } = await provider.revision(document, "HEAD");
  // An older `botdepot attach` does not say.
  if (!repository) throw new HostFsError("METHOD_NOT_FOUND", "its `botdepot attach` is too old");
  const files = new Map<string, Promise<FileLink>>();

  const locate = async (file: string, rev: string): Promise<FileLink> => {
    let kind = "blob";
    try {
      await provider.readAt(file, rev, 0);
    } catch (err) {
      const code = err instanceof HostFsError ? err.code : "";
      if (code === "EISDIR") kind = "tree";
      else if (code === "ENOENT")
        return {
          problem: `${file} is not in the repository at ${rev.slice(0, 12)}, so it gets no link.`,
        };
      // An empty file is read; any other is over the limit of 0 bytes, which says that it exists.
      else if (code !== "FILE_TOO_LARGE") return {};
    }
    const found = await provider.revision(file, rev);
    if (found.repository !== repository) return {};
    const place = found.repositoryPath.split("/").map(encodeURIComponent).join("/");
    return { href: `${address}/${kind}/${found.commit}/${place}` };
  };

  return async (target) => {
    // A comparison has no single file to go to.
    if (target.diff) return {};
    const rev = target.rev ?? commit;
    const key = `${rev}\0${target.path}`;
    const file = files.get(key) ?? locate(target.path, rev).catch((): FileLink => ({}));
    files.set(key, file);
    const { href, problem } = await file;
    return href ? { href: href + fragment(target) } : { problem };
  };
}

/** The lines of `target` as GitHub writes them, or its anchor. */
function fragment({ anchor, startLine, endLine, startColumn, endColumn }: FileTarget): string {
  if (startLine === undefined) return anchor ? `#${encodeURIComponent(anchor)}` : "";
  const place = (line: number | undefined, column: number | undefined) =>
    `L${line}${column === undefined ? "" : `C${column}`}`;
  const start = place(startLine, startColumn);
  const end = place(endLine ?? startLine, endColumn);
  return start === end ? `#${start}` : `#${start}-${end}`;
}
