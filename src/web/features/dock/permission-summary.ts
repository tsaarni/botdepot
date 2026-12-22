/** The question and context line a permission card shows for an agent's request. */
import type { PermissionRequest } from "../../../protocol/ws-ui.ts";

export interface PermissionSummary {
  /** A yes/no question such as "Edit `app.ts`?"; the name in backticks is `subject`. */
  title: string;
  /** The file or host the question names, shown in code style; undefined when it names none. */
  subject?: string;
  /** The agent, kind, and target path joined by " · "; empty parts are left out. */
  context: string;
}

const FILE_VERBS: Record<string, string> = {
  edit: "Edit",
  delete: "Delete",
  move: "Move",
  read: "Read",
};

/**
 * Phrases a permission request as a question by its kind and target. Falls back to the agent's
 * own title with a question mark when the kind has no target or is unknown, as for MCP tools.
 */
export function permissionSummary(
  request: PermissionRequest,
  agentName?: string,
): PermissionSummary {
  const target = request.toolCall?.target;
  const context = [agentName, request.kind, target?.displayPath].filter(Boolean).join(" · ");
  const kind = request.kind ?? "";
  if (kind === "execute") return { title: "Run a command?", context };
  const verb = FILE_VERBS[kind];
  if (verb && target) {
    const name = target.displayPath.split("/").filter(Boolean).pop() ?? target.displayPath;
    return { title: `${verb} ${name}?`, subject: name, context };
  }
  if (kind === "fetch") {
    const host = urlHost(request.rawInput);
    if (host) return { title: `Fetch ${host}?`, subject: host, context };
  }
  const title = request.title.trim() || "Allow this tool call";
  return { title: title.endsWith("?") ? title : `${title}?`, context };
}

function urlHost(rawInput: unknown): string | undefined {
  if (typeof rawInput !== "object" || rawInput === null) return undefined;
  const url = (rawInput as { url?: unknown }).url;
  if (typeof url !== "string") return undefined;
  try {
    return new URL(url).host || undefined;
  } catch {
    return undefined;
  }
}
