/** Server-side MCP server built on `@modelcontextprotocol/sdk` (`POST /api/mcp`). */
import type { IncomingMessage, ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import type { SubmitArtifactResult } from "../protocol/rest-api.ts";
import type { SourceArtifactKind } from "../protocol/ws-ui.ts";
import { getGuide, listGuides, type ManualRuntimeContext } from "./guides.ts";

export interface McpSessionTarget {
  id: string;
  submitSource(
    kind: SourceArtifactKind,
    id: string,
    source: string,
    caption?: string,
  ): SubmitArtifactResult;
  submitFile(id: string, path: string, caption?: string): Promise<SubmitArtifactResult>;
}

/** The tool result for a submit: the result as JSON, flagged as an error when it failed. */
function submitResult(result: SubmitArtifactResult) {
  return {
    ...(result.ok ? {} : { isError: true }),
    content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
  };
}

const noSession = {
  isError: true,
  content: [
    {
      type: "text" as const,
      text: "Missing or unknown BotDepot session (X-Botdepot-Session header).",
    },
  ],
};

const idSchema = z
  .string()
  .min(1)
  .describe(
    "Short kebab-case identifier, unique in the session (e.g. 'request-flow'). Reusing an id updates that artifact in every reply that shows it.",
  );
const captionSchema = z
  .string()
  .optional()
  .describe("Optional short caption shown below the artifact.");

/**
 * The `botdepot` MCP server. It sends no `instructions`: the session's instructions already reach
 * the agent, and the tool descriptions carry the details of each call.
 */
export function createBotdepotMcpServer(
  session: McpSessionTarget | undefined,
  manualContext?: ManualRuntimeContext,
): McpServer {
  const server = new McpServer({ name: "botdepot", version: "0.1.0" });

  server.registerTool(
    "get_guide",
    {
      title: "Get BotDepot Guide",
      description:
        "Fetch concise syntax and formatting guides for BotDepot features (e.g. pass topic='diagram' before drawing a diagram, or omit topic to list available topics).",
      inputSchema: {
        topic: z
          .string()
          .optional()
          .describe("Guide topic name (e.g. 'diagram', 'mdx'). Omit to list available topics."),
      },
    },
    async ({ topic }) => {
      const normalized = topic?.trim() ?? "";
      if (!normalized) {
        return {
          content: [{ type: "text", text: JSON.stringify({ topics: listGuides() }, null, 2) }],
        };
      }
      const guide = getGuide(normalized, manualContext);
      if (!guide) {
        const available = listGuides()
          .map((g) => g.topic)
          .join(", ");
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Unknown guide topic "${normalized}". Available topics: ${available}`,
            },
          ],
        };
      }
      return {
        content: [{ type: "text", text: guide.content }],
      };
    },
  );

  server.registerTool(
    "submit_artifact_source",
    {
      title: "Submit Artifact Source",
      description:
        "Submit or update an artifact that the server compiles from source text. Kind 'diagram' takes a `(d) => { ... }` draw function: call get_guide({ topic: 'diagram' }) first. When ok is true, put the returned `reference` on its own line in your reply; for a diagram it can take `<Step>` children. If ok is false or warnings appear, fix the diagnostics and resubmit with the same id.",
      inputSchema: {
        id: idSchema,
        kind: z.enum(["diagram"]).describe("What the source is."),
        source: z.string().describe("The source text, such as a diagram's draw function."),
        caption: captionSchema,
      },
    },
    async ({ id, kind, source, caption }) =>
      session ? submitResult(session.submitSource(kind, id.trim(), source, caption)) : noSession,
  );

  server.registerTool(
    "submit_artifact_file",
    {
      title: "Submit Artifact File",
      description:
        "Submit or update an artifact from a file in the workspace, such as a screenshot, video, audio, PDF, or single-file HTML mockup. The server stores a copy and detects its kind from the content. When ok is true, put the returned `reference` on its own line in your reply.",
      inputSchema: {
        id: idSchema,
        path: z
          .string()
          .min(1)
          .describe("File path, relative to the session's directory or absolute. At most 10 MB."),
        caption: captionSchema,
      },
    },
    async ({ id, path, caption }) =>
      session ? submitResult(await session.submitFile(id.trim(), path, caption)) : noSession,
  );

  return server;
}

/** Handle a single Streamable HTTP MCP request (`POST /api/mcp`) in stateless JSON response mode. */
export async function handleMcpHttpRequest(
  session: McpSessionTarget | undefined,
  req: IncomingMessage,
  res: ServerResponse,
  parsedBody: unknown,
  manualContext?: ManualRuntimeContext,
): Promise<void> {
  const server = createBotdepotMcpServer(session, manualContext);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    await transport.handleRequest(req, res, parsedBody);
  } finally {
    await transport.close();
    await server.close();
  }
}
