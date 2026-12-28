/** `sampleWorkspace`: the files of the sample sessions, as the server shows them in the file viewer. */
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FileViewResponse } from "../../src/protocol/rest-api.ts";
import { LocalFileProvider } from "../../src/server/base/local-file-provider.ts";
import { loadSessionFileView } from "../../src/server/documents/files.ts";
import { SAMPLE_CWD } from "./sample-cwd.ts";

/** Code of the project that is also in the sample workspace, at the same path. */
const COPIED = ["src/web/ui/button.tsx", "src/web/ui/switch.tsx"];

/**
 * The views of a small workspace with the files `written`, by path, and some code of the project.
 * They are keyed by path in the workspace: `""` for the workspace itself, and folders without a
 * slash at the end.
 */
export async function sampleWorkspace(
  written: Record<string, string>,
): Promise<Record<string, FileViewResponse>> {
  // The real path, since the server resolves links such as `/tmp` on macOS.
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "botdepot-lab-files-")));
  try {
    for (const file of COPIED) cpSync(file, path.join(root, file));
    for (const [file, text] of Object.entries(written)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    }
    const provider = new LocalFileProvider(root);
    const views: Record<string, FileViewResponse> = {};
    const add = async (file: string) => {
      const view = await loadSessionFileView("sample", provider, { path: path.join(root, file) });
      views[file] = JSON.parse(JSON.stringify(view).replaceAll(root, SAMPLE_CWD));
      if (view.kind !== "directory") return;
      for (const { name } of view.entries) await add(path.posix.join(file, name));
    };
    await add("");
    return views;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
