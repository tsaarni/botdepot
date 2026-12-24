/** The routes agents call: BotDepot's MCP server and the same tools over REST for the CLI. */
import type { IncomingMessage } from "node:http";
import os from "node:os";
import path from "node:path";
import type { ConnectInfo } from "../../protocol/ws-ui.ts";
import { tildePath } from "../../shared/host-fs.ts";
import { configDir, stateDir } from "../../shared/paths.ts";
import { writeHostFiles } from "../base/host-write.ts";
import { formatDiagnostic, isDocumentPath } from "../documents/document-check.ts";
import { exportDocument, type PageSizes, singleHtmlFile } from "../documents/document-export.ts";
import type { ManualRuntimeContext } from "../prompts/guides.ts";
import type { Session } from "../sessions/session.ts";
import { exportSession, type SessionExport } from "../sessions/session-export.ts";
import type { SessionHub } from "../sessions/session-hub.ts";
import {
  BOTDEPOT_TOOLS,
  describeTools,
  executeTool,
  type ToolContext,
  type ToolResult,
} from "../sessions/tools.ts";
import { handleMcpHttpRequest } from "./mcp.ts";
import type { Route } from "./request-checks.ts";
import { readJsonBody, readJsonObjectBody, sessionIdHeader } from "./requests.ts";
import { sendJson } from "./responses.ts";

/** `connectInfo` is read on each call, since it is known only once the server listens. */
export function toolRoutes(hub: SessionHub, connectInfo: () => ConnectInfo | undefined): Route[] {
  const callingSession = (req: IncomingMessage) => hub.get(sessionIdHeader(req) ?? "");
  const toolContext = (session: Session | undefined): ToolContext => ({
    session,
    manualContext: manualContext(hub, connectInfo(), session),
    ...(session
      ? {
          sendMessage: (input) => hub.guests.sendAgentMessage(session.id, input),
          exportSession: (input) => exportSessionTo(hub, session, input.dir),
          exportDocument: (input) => exportDocumentTo(session, input),
        }
      : {}),
  });

  return [
    {
      method: "POST",
      pattern: /^\/api\/mcp$/,
      access: "agent",
      handle: async (req, res) => {
        const body = await readJsonBody(req);
        const session = callingSession(req);
        session?.noteMcpContact();
        await handleMcpHttpRequest(toolContext(session), req, res, body);
      },
    },
    {
      method: "GET",
      pattern: /^\/api\/tools$/,
      access: "agent",
      handle: (_req, res) => sendJson(res, 200, { tools: describeTools() }),
    },
    {
      method: "POST",
      pattern: /^\/api\/tools\/([^/]+)$/,
      access: "agent",
      handle: async (req, res, [name]) => {
        const body = await readJsonObjectBody(req);
        if (!body.ok) {
          sendJson(res, 400, { error: "Request body must be a JSON object." });
          return;
        }
        const result = await executeTool(name, toolContext(callingSession(req)), body.value);
        if (result) sendJson(res, 200, result);
        else {
          sendJson(res, 404, {
            error: `Unknown tool: ${name}`,
            tools: BOTDEPOT_TOOLS.map((t) => t.name),
          });
        }
      },
    },
  ];
}

/** Export `session` into `dir` on its host for the `export_session` tool, with each diagram as a light and a dark SVG. */
async function exportSessionTo(
  hub: SessionHub,
  session: Session,
  target: string,
): Promise<ToolResult> {
  const dir = target.trim() || ".";
  let exported: SessionExport;
  try {
    exported = await exportSession(hub.exportSource(session), {
      theme: "auto",
      diagramFormat: "svg",
      includeSteps: false,
    });
  } catch (err) {
    return {
      isError: true,
      text: `Could not export the session: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const outcome = await writeHostFiles(
    session.getFileProvider(),
    exported.files.map((f) => ({ path: path.join(dir, f.name), data: f.data })),
  );
  if (!outcome.ok) return { isError: true, text: outcome.text };
  return {
    text: ["Exported the session:", ...outcome.written.map((w) => `- ${w.displayPath}`)].join("\n"),
  };
}

/** Export the document at `input.path` on the session's host as the HTML file `input.output` there, for the `export_documents` tool. */
async function exportDocumentTo(
  session: Session,
  input: { path: string; output: string; title?: string },
): Promise<ToolResult> {
  const failed = (reason: string): ToolResult => ({
    isError: true,
    text: `Could not export ${input.path}: ${reason}`,
  });
  if (!isDocumentPath(input.path)) return failed("it is not a .md or .mdx file.");
  const provider = session.getFileProvider();
  if (!provider) return failed("the session's host is not connected.");
  try {
    const { data, resolvedPath } = await provider.read(input.path);
    const document = await exportDocument(resolvedPath, Buffer.from(data).toString("utf8"), {
      title: input.title,
      sessionId: session.id,
      provider,
    });
    const { html, sizes } = singleHtmlFile(document);
    const outcome = await writeHostFiles(provider, [
      { path: input.output, data: Buffer.from(html, "utf8") },
    ]);
    if (!outcome.ok) return { isError: true, text: outcome.text };
    const lines = [
      `Exported "${document.title}" to ${outcome.written[0]?.displayPath ?? input.output}`,
      formatSizes(sizes),
    ];
    if (document.problems.length > 0) {
      lines.push("", "Problems:", ...document.problems.map(formatDiagnostic));
    }
    if (document.remote.length > 0) {
      lines.push("", "The page loads from the web:", ...document.remote.map((url) => `- ${url}`));
    }
    return { text: lines.join("\n") };
  } catch (err) {
    return failed(err instanceof Error ? err.message : String(err));
  }
}

/** A page's sizes in one line, such as `62.1 KB: body 29.2 KB, styles 6.1 KB, Inter Variable 22.3 KB`. */
function formatSizes({ body, data, images, styles, fonts, scripts, total }: PageSizes): string {
  const size = (bytes: number) => `${(bytes / 1000).toFixed(1)} KB`;
  // A family can have a file for each script.
  const families = new Map<string, number>();
  for (const { family, bytes } of fonts) families.set(family, (families.get(family) ?? 0) + bytes);
  const parts = [
    ["body", body],
    ...(data ? [["data", data]] : []),
    ...(images ? [["images", images]] : []),
    ["styles", styles],
    ...families,
    ...scripts.map(({ name, bytes }) => [`${name} script`, bytes]),
  ] as [string, number][];
  return `Size ${size(total)}: ${parts.map(([name, bytes]) => `${name} ${size(bytes)}`).join(", ")}`;
}

/** Build non-secret server and session facts appended to the `user-*` guides. */
function manualContext(
  hub: SessionHub,
  connectInfo: ConnectInfo | undefined,
  session: Session | undefined,
): ManualRuntimeContext {
  const info = session?.info();
  const features = info?.features;
  return {
    launchEnabled: hub.config.launch.enabled,
    agents: hub.launchAgents.map((a) => a.name),
    tls: connectInfo?.tls ?? false,
    loopbackOnly: connectInfo?.loopbackOnly ?? true,
    configDir: tildePath(configDir(), os.homedir()),
    stateDir: tildePath(stateDir(), os.homedir()),
    ...(info
      ? {
          session: {
            agentName: info.agentName ?? info.command,
            ...(features
              ? {
                  features: {
                    canSteer: features.canSteer,
                    canRestore: features.canRestore,
                    canFork: features.canFork,
                    acceptedAttachments: features.acceptedAttachmentTypes.length > 0,
                  },
                }
              : {}),
          },
        }
      : {}),
  };
}
