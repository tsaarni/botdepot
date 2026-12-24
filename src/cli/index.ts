#!/usr/bin/env node
/** Standalone CLI entry point (bundled to `dist/cli.js` for global link and `npx`). */
import { existsSync } from "node:fs";
import { runAttach } from "./attach.ts";
import { runMcpBridge } from "./mcp.ts";
import { runTool } from "./tool.ts";

function printHelp(): void {
  console.error(
    [
      "Usage: botdepot <command> [options]",
      "",
      "Commands:",
      "  serve [--listen <host[:port]>] [--config-dir <dir>]",
      "                                                   Start the server (default 127.0.0.1:5173, plain HTTP)",
      "  attach [--title <title>] [--connect <https://...> --auth <token>.<fp> | --connect <http://...> --auth <token>] [--config-dir <dir>] -- <cmd> [args...]",
      "                                                   Attach an ACP agent from the current directory",
      "  export <dir or files> -o <file.html or folder> [--title <title>]",
      "                                                   Export Markdown and MDX documents as HTML, without a server",
      "  mcp [--session <id>] [--config-dir <dir>]        Stdio-to-HTTP/HTTPS MCP bridge for ACP session/new",
      "  tool [--session <id>] [--config-dir <dir>] [<name> [--<param> <value> ...]]",
      "                                                   List or invoke BotDepot's agent tools",
      "",
      "Examples:",
      "  botdepot serve --listen 0.0.0.0:5173",
      "  botdepot attach -- agy acp",
      "  botdepot attach --connect http://192.168.1.10:5173 --auth <token> -- agy acp",
      "  botdepot attach --connect https://192.168.1.10:5173 --auth <token>.<fp> -- agy acp",
      "  KIRO_TRUST_CLASSIFIER_MODE=enforce botdepot attach -- kiro-cli acp --agent-engine v3",
      "  botdepot attach -- npx @agentclientprotocol/claude-agent-acp",
      "  botdepot attach -- npx -y @openma/pi-acp",
      "  botdepot attach -- copilot --acp",
      "  botdepot export docs -o site",
    ].join("\n"),
  );
}

/** The commands that need the server bundle, which only they load. */
async function serverCommands() {
  const built = new URL("./server.js", import.meta.url);
  const source = new URL("../server/http/commands.ts", import.meta.url);
  return (await import(existsSync(built) ? built.href : source.href)) as Record<
    "runServe" | "runExport",
    (args: string[]) => Promise<void>
  >;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const cmd = argv[0];

  if (!cmd || cmd === "-h" || cmd === "--help") {
    printHelp();
    process.exit(cmd ? 0 : 1);
  }

  if (cmd === "serve") {
    await (await serverCommands()).runServe(argv.slice(1));
    return;
  }

  if (cmd === "export") {
    await (await serverCommands()).runExport(argv.slice(1));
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

  if (cmd === "tool") {
    await runTool(argv.slice(1));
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
