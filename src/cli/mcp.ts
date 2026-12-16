/** Thin zero-dependency stdio-to-HTTP MCP bridge: relays JSON-RPC lines to `POST /api/mcp`. */
import { createInterface } from "node:readline";
import { readOption } from "../protocol/cli-option.ts";
import { ServerClient } from "./client.ts";

export async function runMcpBridge(argv: string[]): Promise<void> {
  let sessionId: string | undefined;
  let configDir: string | undefined;

  for (let i = 0; i < argv.length; ) {
    const session = readOption(argv, i, "session");
    const dir = readOption(argv, i, "config-dir");
    if (!session && !dir) throw new Error(`Unknown option: ${argv[i]}`);
    if (session) sessionId = session.value;
    if (dir) configDir = dir.value;
    i = (session ?? dir)?.next ?? i + 1;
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
        else continue; // JSON-RPC notifications get no response.
      } catch {}
      const message = err instanceof Error ? err.message : String(err);
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32603, message } })}\n`,
      );
    }
  }
}
