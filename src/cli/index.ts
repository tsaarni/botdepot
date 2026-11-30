#!/usr/bin/env node
/** Standalone CLI entry point (bundled to `dist/cli.js` for global link and `npx`). */
import { existsSync } from "node:fs";
import type { SubmitArtifactResult } from "../protocol/rest-api.ts";
import { runAttach } from "./attach.ts";
import { ServerClient } from "./client.ts";
import { runMcpBridge } from "./mcp.ts";
import { submitReport } from "./submit-report.ts";

function printHelp(): void {
  console.error(
    [
      "Usage: botdepot <command> [options]",
      "",
      "Commands:",
      "  serve [--listen <host[:port]>] [--rotate-credentials] [--config-dir <dir>]",
      "                                                   Start the server (default 127.0.0.1:5173, plain HTTP)",
      "  attach [--title <title>] [--connect <https://...> --auth <token>.<fp> | --connect <http://...> --auth <token>] [--config-dir <dir>] -- <cmd> [args...]",
      "                                                   Attach an ACP agent from the current directory",
      "  mcp [--session <id>] [--config-dir <dir>]        Stdio-to-HTTP/HTTPS MCP bridge for ACP session/new",
      "  submit <kind> <id> [--session <id>] [--caption <text>] [--config-dir <dir>]",
      "                                                   Submit an artifact from stdin to the active session",
      "  guide [topic] [--config-dir <dir>]               Fetch a syntax guide (or list available topics)",
      "",
      "Examples:",
      "  botdepot serve --listen 0.0.0.0:5173",
      "  botdepot attach -- agy acp",
      "  botdepot attach --connect http://192.168.1.10:5173 --auth <token> -- agy acp",
      "  botdepot attach --connect https://192.168.1.10:5173 --auth <token>.<fp> -- agy acp",
      "  KIRO_TRUST_CLASSIFIER_MODE=enforce botdepot attach -- kiro-cli acp --agent-engine v3",
      "  botdepot attach -- npx @agentclientprotocol/claude-agent-acp",
      "  botdepot attach -- npx -y @openma/pi-acp",
    ].join("\n"),
  );
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function runSubmit(argv: string[]): Promise<void> {
  let sessionId: string | undefined;
  let configDir: string | undefined;
  let caption: string | undefined;
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--session" && argv[i + 1]) {
      sessionId = argv[++i];
    } else if (arg === "--config-dir" && argv[i + 1]) {
      configDir = argv[++i];
    } else if (arg === "--caption" && argv[i + 1]) {
      caption = argv[++i];
    } else if (!arg.startsWith("-")) {
      positional.push(arg);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  const [kind, id] = positional;
  if (!kind || !id) {
    throw new Error(
      "Usage: botdepot submit <kind> <id> [--session <id>] [--caption <text>] < source",
    );
  }

  const source = await readStdin();
  const client = new ServerClient({ configDir, sessionId });
  const result = await client.submitArtifact<SubmitArtifactResult>(kind, id, { source, caption });
  console.log(submitReport(kind, id, result));
  if (!result.ok) process.exitCode = 1;
}

async function runGuide(argv: string[]): Promise<void> {
  let configDir: string | undefined;
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--config-dir" && argv[i + 1]) {
      configDir = argv[++i];
    } else if (!arg.startsWith("-")) {
      positional.push(arg);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  const topic = positional[0];
  const client = new ServerClient({ configDir });
  const result = await client.getGuide<{ content?: string; topics?: unknown }>(topic);
  if (topic && typeof result.content === "string") {
    console.log(result.content);
  } else {
    console.log(JSON.stringify(result, null, 2));
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const cmd = argv[0];

  if (!cmd || cmd === "-h" || cmd === "--help") {
    printHelp();
    process.exit(cmd ? 0 : 1);
  }

  if (cmd === "serve") {
    const builtServer = new URL("./server.js", import.meta.url);
    const devServer = new URL("../server/serve.ts", import.meta.url);
    const mod = (await import(existsSync(builtServer) ? builtServer.href : devServer.href)) as {
      runServe: (args: string[]) => Promise<void>;
    };
    await mod.runServe(argv.slice(1));
    return;
  }

  if (cmd === "attach") {
    await runAttach(argv.slice(1));
    return;
  }

  if (cmd === "--") {
    await runAttach(argv);
    return;
  }

  if (cmd === "mcp") {
    await runMcpBridge(argv.slice(1));
    return;
  }

  if (cmd === "submit") {
    await runSubmit(argv.slice(1));
    return;
  }

  if (cmd === "guide") {
    await runGuide(argv.slice(1));
    return;
  }

  console.error(`Unknown command: ${cmd}\n`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
