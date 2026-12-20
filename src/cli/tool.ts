/** Zero-knowledge CLI subcommand (`botdepot tool`) that discovers and invokes `/api/tools`. */
import { readOption } from "../protocol/cli-option.ts";
import type { ToolDescriptor } from "../protocol/rest-api.ts";
import { ServerClient } from "./client.ts";

const TOOL_USAGE = [
  "Usage:",
  "  botdepot tool [--session <id>] [--config-dir <dir>]",
  "  botdepot tool [--session <id>] [--config-dir <dir>] <name> --help",
  "  botdepot tool [--session <id>] [--config-dir <dir>] <name> [--<param> <value> ...]",
  "",
  "Pass '-' as a parameter value (e.g. --source -) to read that parameter from stdin.",
].join("\n");

type ParsedToolCommand =
  | { kind: "usage" }
  | { kind: "list"; sessionId?: string; configDir?: string }
  | { kind: "tool-help"; name: string; sessionId?: string; configDir?: string }
  | {
      kind: "call";
      name: string;
      params: Record<string, string>;
      stdinParam?: string;
      sessionId?: string;
      configDir?: string;
    };

/** Parse `botdepot tool` arguments with transport flags strictly before `<name>`. */
export function parseToolArgs(argv: string[]): ParsedToolCommand {
  let sessionId: string | undefined;
  let configDir: string | undefined;
  let name: string | undefined;
  let i = 0;

  while (i < argv.length) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      return { kind: "usage" };
    }
    const session = readOption(argv, i, "session");
    const dir = readOption(argv, i, "config-dir");
    if (session) sessionId = session.value;
    if (dir) configDir = dir.value;
    const option = session ?? dir;
    if (option) {
      i = option.next;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      name = arg;
      i += 1;
      break;
    }
  }

  if (!name) {
    return { kind: "list", sessionId, configDir };
  }

  const params: Record<string, string> = {};
  let stdinParam: string | undefined;

  for (; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      return { kind: "tool-help", name, sessionId, configDir };
    }
    if (!arg.startsWith("--") || arg === "--") {
      throw new Error(`Unexpected argument: ${arg}\n\n${TOOL_USAGE}`);
    }

    const eqIdx = arg.indexOf("=", 2);
    let paramName: string;
    let value: string;
    if (eqIdx !== -1) {
      paramName = arg.slice(2, eqIdx);
      value = arg.slice(eqIdx + 1);
    } else {
      paramName = arg.slice(2);
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for --${paramName}`);
      }
      value = argv[++i];
    }

    if (!paramName) {
      throw new Error(`Invalid option: ${arg}`);
    }
    if (Object.hasOwn(params, paramName) || stdinParam === paramName) {
      throw new Error(`Duplicate option: --${paramName}`);
    }

    if (value === "-") {
      if (stdinParam) {
        throw new Error(
          `Only one parameter may read from stdin ("-"): both --${stdinParam} and --${paramName} specified "-".`,
        );
      }
      stdinParam = paramName;
    } else {
      params[paramName] = value;
    }
  }

  return { kind: "call", name, params, stdinParam, sessionId, configDir };
}

/** Format the response of `GET /api/tools` for `botdepot tool`. */
export function formatToolList(tools: ToolDescriptor[]): string {
  const lines = ["Available tools:"];
  for (const tool of tools) {
    // A description may go on with usage notes; the list shows its first line.
    lines.push(`  ${tool.name} — ${tool.description.split("\n", 1)[0]}`);
  }
  lines.push("", "Run `botdepot tool <name> --help` for parameters.");
  return lines.join("\n");
}

/** Format a single tool's descriptor for `botdepot tool <name> --help`. */
export function formatToolHelp(tool: ToolDescriptor): string {
  const lines = [`${tool.name} — ${tool.title}`, "", tool.description];
  if (tool.params.length > 0) {
    lines.push("", "Parameters:");
    for (const p of tool.params) {
      const tags: string[] = [];
      if (p.required) tags.push("required");
      if (p.enum && p.enum.length > 0) tags.push(`one of: ${p.enum.join(", ")}`);
      const meta = tags.length > 0 ? ` [${tags.join("; ")}]` : "";
      const desc = p.description ? `  ${p.description}` : "";
      lines.push(`  --${p.name} <value>${meta}${desc}`);
    }
  }
  return lines.join("\n");
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer));
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Execute the `botdepot tool` subcommand. */
export async function runTool(argv: string[]): Promise<void> {
  const cmd = parseToolArgs(argv);
  if (cmd.kind === "usage") {
    console.log(TOOL_USAGE);
    return;
  }

  const client = new ServerClient({ configDir: cmd.configDir, sessionId: cmd.sessionId });

  if (cmd.kind === "list") {
    const { tools } = await client.listTools();
    console.log(formatToolList(tools));
    return;
  }

  if (cmd.kind === "tool-help") {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === cmd.name);
    if (!tool) {
      const available = tools.map((t) => t.name).join(", ");
      throw new Error(`Unknown tool: ${cmd.name}. Available tools: ${available}`);
    }
    console.log(formatToolHelp(tool));
    return;
  }

  const input: Record<string, string> = { ...cmd.params };
  if (cmd.stdinParam) {
    input[cmd.stdinParam] = await readStdin();
  }

  const result = await client.callTool(cmd.name, input);
  console.log(result.text);
  if (result.isError) process.exitCode = 1;
}
