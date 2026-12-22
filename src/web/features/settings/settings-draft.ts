/** The settings page's editable form state, and its conversion to and from `Settings`. */
import type { Settings } from "../../../protocol/rest-api.ts";
import { shellQuote } from "../../data/shell-commands.ts";

/** One agent as its form fields hold it; empty text means the field is not set. */
export interface AgentDraft {
  /** Stable React key for the agent's card, kept while its id is edited. */
  key: string;
  id: string;
  name: string;
  command: string;
  /** Arguments as one shell-like line: spaces separate them, quotes keep spaces inside one. */
  args: string;
  /** One `NAME=value` per line. */
  env: string;
}

export interface SettingsDraft {
  agents: AgentDraft[];
  instructions: boolean;
  /** The user's own text sent after BotDepot's instructions; empty adds none. */
  instructionsAdditions: string;
  tools: Settings["tools"];
  listenAddress: string;
  tlsCert: string;
  tlsKey: string;
  insecure: boolean;
  launch: boolean;
  ui: Settings["ui"];
  /** Team chat limits as typed; whole numbers, `0` for no limit. */
  teamChatPosts: string;
  teamChatMinutes: string;
  authToken: string;
}

let nextKey = 0;

/** A new agent card's fields, empty except for `id`. */
export function newAgentDraft(id: string): AgentDraft {
  nextKey += 1;
  return { key: `agent-${nextKey}`, id, name: "", command: "", args: "", env: "" };
}

/** `items` with the item at `from` moved to `to`, both indexes clamped to the list. */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  const target = Math.max(0, Math.min(next.length - 1, to));
  if (from < 0 || from >= next.length || from === target) return next;
  const [item] = next.splice(from, 1);
  next.splice(target, 0, item);
  return next;
}

export function draftFromSettings(settings: Settings): SettingsDraft {
  return {
    agents: settings.agents.map((agent) => ({
      ...newAgentDraft(agent.id),
      name: agent.name ?? "",
      command: agent.command ?? "",
      args: agent.args ? joinArgs(agent.args) : "",
      env: joinEnv(agent.env ?? {}),
    })),
    instructions: settings.prompts.instructions.enabled,
    instructionsAdditions: settings.prompts.instructions.additions ?? "",
    tools: settings.tools,
    listenAddress: settings.listen.address ?? "",
    tlsCert: settings.listen.tlsCert ?? "",
    tlsKey: settings.listen.tlsKey ?? "",
    insecure: settings.listen.insecure,
    launch: settings.launch,
    ui: settings.ui,
    teamChatPosts: String(settings.teamChat.posts),
    teamChatMinutes: String(settings.teamChat.minutes),
    authToken: settings.authToken ?? "",
  };
}

/** The settings the draft describes. Throws when an arguments or environment field cannot be read. */
export function settingsFromDraft(draft: SettingsDraft): Settings {
  const text = (value: string) => value.trim() || undefined;
  return {
    agents: draft.agents.map((agent) => {
      const args = text(agent.args);
      const env = text(agent.env);
      return {
        id: agent.id.trim(),
        ...(text(agent.name) ? { name: text(agent.name) } : {}),
        ...(text(agent.command) ? { command: text(agent.command) } : {}),
        ...(args ? { args: splitArgs(args) } : {}),
        ...(env ? { env: parseEnv(env, agent.id) } : {}),
      };
    }),
    prompts: {
      instructions: {
        enabled: draft.instructions,
        ...(text(draft.instructionsAdditions)
          ? { additions: text(draft.instructionsAdditions) }
          : {}),
      },
    },
    tools: draft.tools,
    listen: {
      ...(text(draft.listenAddress) ? { address: text(draft.listenAddress) } : {}),
      ...(!draft.insecure && text(draft.tlsCert) ? { tlsCert: text(draft.tlsCert) } : {}),
      ...(!draft.insecure && text(draft.tlsKey) ? { tlsKey: text(draft.tlsKey) } : {}),
      insecure: draft.insecure,
    },
    launch: draft.launch,
    ui: draft.ui,
    teamChat: {
      posts: parseLimit(draft.teamChatPosts, "Team chat posts"),
      minutes: parseLimit(draft.teamChatMinutes, "Team chat minutes"),
    },
    ...(text(draft.authToken) ? { authToken: text(draft.authToken) } : {}),
  };
}

/** A limit field as a whole number. Throws when it is empty or not a whole number. */
function parseLimit(value: string, label: string): number {
  const clean = value.trim();
  const n = Number(clean);
  if (!/^\d+$/.test(clean) || !Number.isSafeInteger(n)) {
    throw new Error(`${label}: enter a whole number, 0 for no limit`);
  }
  return n;
}

/** Arguments as one line, each quoted for the shell when it needs to be. */
export function joinArgs(args: readonly string[]): string {
  return args.map(shellQuote).join(" ");
}

/** An environment as `NAME=value` lines, the form `parseEnv` reads. */
export function joinEnv(env: Readonly<Record<string, string>>): string {
  return Object.entries(env)
    .map(([name, value]) => `${name}=${value}`)
    .join("\n");
}

/**
 * Split a line into arguments the way a shell splits words: whitespace separates them, single
 * quotes keep text as it is, double quotes and `\` escape. No expansion. Throws on an open quote.
 */
export function splitArgs(line: string): string[] {
  const args: string[] = [];
  let current = "";
  let started = false;
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      else current += ch;
    } else if (quote === '"') {
      if (ch === '"') quote = null;
      else if (ch === "\\" && (line[i + 1] === '"' || line[i + 1] === "\\")) current += line[++i];
      else current += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      started = true;
    } else if (ch === "\\" && i + 1 < line.length) {
      current += line[++i];
      started = true;
    } else if (/\s/.test(ch)) {
      if (started) args.push(current);
      current = "";
      started = false;
    } else {
      current += ch;
      started = true;
    }
  }
  if (quote) throw new Error(`Arguments have an unclosed ${quote} quote`);
  if (started) args.push(current);
  return args;
}

/** `NAME=value` lines as a map; blank lines are skipped. Throws on a line without `=`. */
export function parseEnv(text: string, agentId: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const eq = line.indexOf("=");
    const name = line.slice(0, eq).trim();
    if (eq <= 0 || !name) {
      throw new Error(`Agent "${agentId}" environment: "${line.trim()}" is not NAME=value`);
    }
    env[name] = line.slice(eq + 1);
  }
  return env;
}

/** Whether a listen address (`host[:port]`, `[ipv6]:port`; empty is the default) stays on this host. */
export function isLoopbackAddress(address: string): boolean {
  const value = address.trim();
  if (!value) return true;
  const host = value.startsWith("[")
    ? value.slice(1, value.indexOf("]"))
    : value.includes(":") && value.indexOf(":") === value.lastIndexOf(":")
      ? value.slice(0, value.indexOf(":"))
      : value;
  const clean = host.toLowerCase();
  // The same hosts as the server's `isLoopbackHost`.
  return clean === "127.0.0.1" || clean === "localhost" || clean === "::1";
}
