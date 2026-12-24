/** The routes agents call: BotDepot's MCP server and the same tools over REST for the CLI. */
import type { IncomingMessage } from "node:http";
import os from "node:os";
import path from "node:path";
import type { ConnectInfo } from "../../protocol/ws-ui.ts";
import { tildePath } from "../../shared/host-fs.ts";
import { configDir, stateDir } from "../../shared/paths.ts";
import { writeHostFiles } from "../base/host-write.ts";
import { type ExportRequest, exportDocuments } from "../documents/export-documents.ts";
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
          exportDocuments: (input) => exportDocumentsTo(session, input),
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

/** Export documents on the session's host into a file or folder there, for the `export_documents` tool. */
async function exportDocumentsTo(session: Session, input: ExportRequest): Promise<ToolResult> {
  const failed = (reason: string): ToolResult => ({
    isError: true,
    text: `Could not export ${input.paths.join(", ")}: ${reason}`,
  });
  const provider = session.getFileProvider();
  if (!provider) return failed("the session's host is not connected.");
  try {
    const { text } = await exportDocuments(input, { provider, sessionId: session.id });
    return { text };
  } catch (err) {
    return failed(err instanceof Error ? err.message : String(err));
  }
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
