/** The file a tool call touches, read from ACP's standard `locations` and diff content. */
import type { ToolCallState, ToolCallTarget } from "../../protocol/ws-ui.ts";
import { resolveHostPath } from "../../shared/host-fs.ts";

/**
 * The first file named by `locations`, or by diffs when there are no locations, with paths
 * resolved on the session's host. `undefined` when the call names no file.
 */
export function toolCallTarget(
  toolCall: ToolCallState,
  cwd: string,
  home: string | undefined,
): ToolCallTarget | undefined {
  const named: { path: string; line?: number }[] =
    toolCall.locations && toolCall.locations.length > 0
      ? toolCall.locations.map((loc) => ({
          path: loc.path,
          ...(typeof loc.line === "number" ? { line: loc.line } : {}),
        }))
      : (toolCall.content ?? []).flatMap((item) =>
          item.type === "diff" ? [{ path: item.path }] : [],
        );
  const resolved = named
    .filter((n) => n.path.trim())
    .map((n) => ({ ...resolveHostPath(n.path, cwd, home), line: n.line }));
  const first = resolved[0];
  if (!first) return undefined;
  const distinct = new Set(resolved.map((r) => r.resolvedPath));
  return {
    path: first.resolvedPath,
    displayPath: first.displayPath,
    ...(resolved.length === 1 && first.line !== undefined ? { line: first.line } : {}),
    more: distinct.size - 1,
  };
}
