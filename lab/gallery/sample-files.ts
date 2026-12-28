/** Answers the app's requests for files of a session from the sample workspace, in place of the server. */
import type { FileViewResponse } from "../../src/protocol/rest-api.ts";
import { readData } from "./data.ts";
import { SAMPLE_CWD, SAMPLE_DISPLAY_CWD } from "./sample-cwd.ts";

const FILE_ROUTE = /^\/api\/sessions\/[^/]+\/file\?(.*)$/;

/** Replaces the page's `fetch`. Requests for anything but the view of a file go on to the real one. */
export function serveSampleFiles(): void {
  const { files } = readData().samples;
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const query = typeof input === "string" ? FILE_ROUTE.exec(input)?.[1] : undefined;
    if (query === undefined) return realFetch(input, init);
    const params = new URLSearchParams(query);
    const asked = params.get("path") ?? "";
    if (params.has("rev") || params.has("diff"))
      return failure(400, "The sample files have no Git history");
    const view = files[workspacePath(asked)];
    if (!view) return failure(404, `The sample workspace has no ${asked}`);
    return Response.json(linesOf(view, params.get("start"), params.get("end")));
  };
}

const failure = (status: number, error: string) => Response.json({ error }, { status });

/** The key of `asked` in the sample files: relative to the workspace, without `.` and `..`. */
function workspacePath(asked: string): string {
  const root = [SAMPLE_CWD, SAMPLE_DISPLAY_CWD].find(
    (dir) => asked === dir || asked.startsWith(`${dir}/`),
  );
  const parts: string[] = [];
  for (const part of (root ? asked.slice(root.length + 1) : asked).split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  // Another absolute path is outside the workspace.
  return !root && /^[/~]/.test(asked) ? asked : parts.join("/");
}

/** Only the lines that an excerpt asks for; other views have no part to cut. */
function linesOf(view: FileViewResponse, start: string | null, end: string | null) {
  if (view.kind !== "code" || (start === null && end === null)) return view;
  const startLine = Number(start ?? 1);
  const endLine = Math.min(Number(end ?? view.totalLines), view.totalLines);
  const lines = view.lines.filter((l) => l.lineNumber >= startLine && l.lineNumber <= endLine);
  return { ...view, startLine, endLine, lines };
}
