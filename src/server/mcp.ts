/** Server-side MCP server built on `@modelcontextprotocol/sdk` (`POST /api/mcp`). */
import type { IncomingMessage, ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import type { SubmitArtifactResult } from "../protocol/rest-api.ts";
import { getGuide, listGuides, type ManualRuntimeContext } from "./guides.ts";

export interface McpSessionTarget {
  id: string;
  submitArtifact(kind: string, id: string, source: string, caption?: string): SubmitArtifactResult;
}

export function createBotdepotMcpServer(
  session: McpSessionTarget | undefined,
  instructions?: string,
  manualContext?: ManualRuntimeContext,
): McpServer {
  const server = new McpServer(
    {
      name: "botdepot",
      version: "0.1.0",
    },
    instructions ? { instructions } : undefined,
  );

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
    "draw_diagram",
    {
      title: "Draw Diagram",
      description:
        'Submit or update a structured diagram artifact for the current BotDepot session. Call get_guide({ topic: \'diagram\' }) first for the `(d) => { ... }` builder API. After ok=true, embed `<Diagram id="..." />` (optionally with `<Step focus="...">...</Step>` children) on its own line in your reply.',
      inputSchema: {
        id: z
          .string()
          .min(1)
          .describe(
            "Short kebab-case identifier, unique in the session (e.g. 'request-flow'). Reusing an id updates that diagram in place.",
          ),
        source: z
          .string()
          .describe(
            "JavaScript draw function `(d) => { ... }` using the BotDepot diagram builder API.",
          ),
        caption: z.string().optional().describe("Optional short caption shown below the diagram."),
      },
    },
    async ({ id, source, caption }) => {
      if (!session) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Missing or unknown BotDepot session (X-Botdepot-Session header).",
            },
          ],
        };
      }
      const result = session.submitArtifact("diagram", id.trim(), source, caption);
      return {
        ...(result.ok ? {} : { isError: true }),
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    },
  );

  return server;
}

/** Handle a single Streamable HTTP MCP request (`POST /api/mcp`) in stateless JSON response mode. */
export async function handleMcpHttpRequest(
  session: McpSessionTarget | undefined,
  req: IncomingMessage,
  res: ServerResponse,
  parsedBody: unknown,
  instructions?: string,
  manualContext?: ManualRuntimeContext,
): Promise<void> {
  const server = createBotdepotMcpServer(session, instructions, manualContext);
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
