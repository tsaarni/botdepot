/** Server-side MCP server built on `@modelcontextprotocol/sdk` (`POST /api/mcp`). */
import type { IncomingMessage, ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { packageVersion } from "../../shared/cli-command.ts";
import { BOTDEPOT_MCP_SERVER, BOTDEPOT_TOOLS, type ToolContext } from "../sessions/tools.ts";

/**
 * The `botdepot` MCP server. It sends no `instructions`: the session's instructions already reach
 * the agent, and the tool descriptions carry the details of each call.
 */
function createBotdepotMcpServer(ctx: ToolContext): McpServer {
  const server = new McpServer({ name: BOTDEPOT_MCP_SERVER, version: packageVersion });

  for (const tool of BOTDEPOT_TOOLS) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
      },
      async (input) => {
        const result = await tool.execute(ctx, input);
        return {
          ...(result.isError ? { isError: true } : {}),
          content: [{ type: "text" as const, text: result.text }],
        };
      },
    );
  }

  return server;
}

/** Handle a single Streamable HTTP MCP request (`POST /api/mcp`) in stateless JSON response mode. */
export async function handleMcpHttpRequest(
  ctx: ToolContext,
  req: IncomingMessage,
  res: ServerResponse,
  parsedBody: unknown,
): Promise<void> {
  const server = createBotdepotMcpServer(ctx);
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
