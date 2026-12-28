/** A stdio MCP server named `probe` with one tool, `echo {text}`, for the option `echoMcp` of `acp`. */
import { createInterface } from "node:readline";

createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line) as { id?: number; method: string; params?: Record<string, unknown> };
  if (msg.id === undefined) return;
  const reply = (result: unknown) =>
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result })}\n`);
  if (msg.method === "initialize") {
    reply({
      protocolVersion: msg.params?.protocolVersion ?? "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "probe", version: "0" },
    });
  } else if (msg.method === "tools/list") {
    reply({
      tools: [
        {
          name: "echo",
          description: "Return the given text.",
          inputSchema: {
            type: "object",
            properties: { text: { type: "string" } },
            required: ["text"],
          },
        },
      ],
    });
  } else if (msg.method === "tools/call") {
    const args = msg.params?.arguments as { text?: unknown } | undefined;
    reply({ content: [{ type: "text", text: String(args?.text ?? "") }] });
  } else {
    reply({});
  }
});
