/**
 * Prompts BotDepot sends to agents: `prompts/<name>.md` templates whose `{{#flag}}` … `{{/flag}}`
 * blocks the code keeps or drops.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { ToolChannel } from "./config.ts";

/**
 * Directory of `<name>.md` prompt files beside this module: `src/server/prompts/` from source,
 * `dist/prompts/` from the bundled `dist/server.js` (copied by `vite.server.config.ts`).
 */
export const PROMPTS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "prompts");

/** Reads every prompt file once, keyed by file name without `.md`. */
function loadPrompts(dir: string): Map<string, string> {
  return new Map(
    readdirSync(dir)
      .filter((name) => name.endsWith(".md"))
      .map((name) => [
        path.basename(name, ".md"),
        readFileSync(path.join(dir, name), "utf8").trim(),
      ]),
  );
}

const PROMPTS = loadPrompts(PROMPTS_DIR);

/** The shipped template `name`, unrendered. */
export function promptTemplate(name: string): string {
  const text = PROMPTS.get(name);
  if (text === undefined) throw new Error(`No prompt "${name}" in ${PROMPTS_DIR}`);
  return text;
}

const BLOCK = /^\{\{#(\w+)\}\}\n([\s\S]*?)^\{\{\/\1\}\}(?:\n|$)/gm;

/**
 * `template` with each `{{#flag}}` … `{{/flag}}` block kept when `flags[flag]` is true and dropped
 * otherwise. The markers stand on lines of their own. Throws on an unknown flag or a stray marker.
 */
export function renderTemplate(template: string, flags: Record<string, boolean>): string {
  const text = template.replace(BLOCK, (_, flag: string, body: string) => {
    if (!(flag in flags)) throw new Error(`Unknown block {{#${flag}}}`);
    return flags[flag] ? body : "";
  });
  const stray = /\{\{[#/]\w+\}\}/.exec(text);
  if (stray) throw new Error(`${stray[0]} needs a matching marker, each on a line of its own`);
  return text.trim();
}

/** The flags the instructions template sees: `mcp` or `cli`, after the tool channel. */
function instructionsFlags(tools: ToolChannel): Record<string, boolean> {
  return { mcp: tools === "mcp", cli: tools === "cli" };
}

/**
 * The instructions for connected agents, from the user's `template` or the shipped one. `tools`
 * keeps the `{{#mcp}}` or the `{{#cli}}` blocks.
 */
export function agentInstructions(tools: ToolChannel, template?: string): string {
  return renderTemplate(template ?? promptTemplate("instructions"), instructionsFlags(tools));
}

/** Throws when `template` does not render for either tool channel. */
export function checkInstructionsTemplate(template: string): void {
  agentInstructions("mcp", template);
  agentInstructions("cli", template);
}

/**
 * The team chat introduction an agent gets once per conversation: its own name `self`, and
 * examples addressed to the teammate `peer` (both without `@`).
 */
export function groupChatIntro(tools: ToolChannel, self: string, peer: string): string {
  return renderTemplate(promptTemplate("group-chat"), instructionsFlags(tools))
    .replaceAll("{{self}}", () => self)
    .replaceAll("{{peer}}", () => peer);
}

/**
 * A team chat message that wakes an agent: the `message` envelope (with any reference header),
 * framed by markers and telling the agent to answer `sender` (`user` or `@name`) with `send_message`.
 */
export function teamMessage(tools: ToolChannel, sender: string, message: string): string {
  return renderTemplate(promptTemplate("team-message"), instructionsFlags(tools))
    .replaceAll("{{sender}}", () => sender)
    .replace("{{message}}", () => message);
}

/** Follows a sent message in the `send_message` result, so the agent does not write it again. */
export function sentMessageNote(): string {
  return promptTemplate("sent-message");
}
