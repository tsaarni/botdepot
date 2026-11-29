/** Thin zero-dependency stdio-to-HTTP MCP bridge: relays JSON-RPC lines to `POST /api/mcp`. */
import { createInterface } from "node:readline";
import { ServerClient } from "./client.ts";

export async function runMcpBridge(argv: string[]): Promise<void> {
  let sessionId: string | undefined;
  let configDir: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--session" && argv[i + 1]) {
      sessionId = argv[++i];
    } else if (arg === "--config-dir" && argv[i + 1]) {
      configDir = argv[++i];
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  const client = new ServerClient({ configDir, sessionId });
  const rl = createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });

  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;

    try {
      const reply = await client.forwardMcp(line);
      if (reply) {
        process.stdout.write(`${reply}\n`);
      }
    } catch (err) {
      let id: string | number | null = null;
      try {
        const parsed = JSON.parse(line) as { id?: string | number | null };
        if (parsed && parsed.id !== undefined) id = parsed.id;
        else continue; // Notification — do not emit an error response.
      } catch {
        // Parse error — respond with id: null.
      }
      const message = err instanceof Error ? err.message : String(err);
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32603, message } })}\n`,
      );
    }
  }
}
