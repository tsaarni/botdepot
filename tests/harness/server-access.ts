/** Reaches a running BotDepot server with its token: the socket of the web UI, and the tools of agents. */
import { WebSocket } from "ws";
import { discoverServerConfig } from "../../src/shared/paths.ts";

export interface ServerAccess {
  /** Without a slash at the end. */
  url: string;
  token: string;
}

/** The running server that keeps its configuration in `configDir`, by default the one that `botdepot attach` finds. */
export function serverAt(configDir?: string): ServerAccess {
  const { url, token } = discoverServerConfig(configDir).config;
  return { url: url.replace(/\/$/, ""), token };
}

/** Opens `/ws/ui`, as a browser tab does. */
export async function openUi({ url, token }: ServerAccess): Promise<WebSocket> {
  const ws = new WebSocket(`${url.replace(/^http/, "ws")}/ws/ui`, {
    headers: { authorization: `Bearer ${token}` },
  });
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  return ws;
}

/** Posts `body` to the server as the agent of `sessionId` does. */
async function postAsAgent(
  { url, token }: ServerAccess,
  sessionId: string,
  route: string,
  body: unknown,
): Promise<Response> {
  const response = await fetch(`${url}${route}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "x-botdepot-session": sessionId,
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${route} answered ${response.status}`);
  return response;
}

/** Reaches BotDepot's MCP server as a real agent does, so the session shows no warning about it. */
export async function reachMcpServer(server: ServerAccess, sessionId: string): Promise<void> {
  await postAsAgent(server, sessionId, "/api/mcp", { jsonrpc: "2.0", id: 1, method: "ping" });
}

/** Calls a BotDepot tool as the agent of `sessionId` does. Fails when the server refuses the request. */
export async function callTool(
  server: ServerAccess,
  sessionId: string,
  name: string,
  input: Record<string, unknown>,
): Promise<{ text: string; isError?: boolean }> {
  const response = await postAsAgent(server, sessionId, `/api/tools/${name}`, input);
  return (await response.json()) as { text: string; isError?: boolean };
}
