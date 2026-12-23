/**
 * Prompts BotDepot sends to agents: `prompts/<name>.md` templates whose `{{#flag}}` … `{{/flag}}`
 * blocks the code keeps or drops.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { UI_SPOTS } from "../../shared/ui-spots.ts";
import type { ToolChannel } from "../base/config.ts";

/**
 * Directory of `<name>.md` prompt files beside this module: `src/server/prompts/templates/` from source,
 * `dist/templates/` from the bundled `dist/server.js` (copied by `vite.server.config.ts`).
 */
const PROMPTS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "templates");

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
function promptTemplate(name: string): string {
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
 * The instructions for connected agents: BotDepot's shipped ones for the `tools` channel, followed
 * by the user's `additions` when set.
 */
export function agentInstructions(tools: ToolChannel, additions?: string): string {
  const own = renderTemplate(promptTemplate("instructions"), instructionsFlags(tools));
  const extra = additions?.trim();
  return extra ? `${own}\n\n${extra}` : own;
}

/** Notes for an agent that answers a question about BotDepot, added to each `user-*` guide it reads. */
export function answerAboutBotdepot(): string {
  const spots = Object.keys(UI_SPOTS).map((id) => `\`${id}\``);
  return promptTemplate("answer-about-botdepot").replace("{{spots}}", () => spots.join(", "));
}

/** The team chat introduction an agent gets once per conversation, naming it `self` (without `@`). */
export function groupChatIntro(self: string): string {
  return promptTemplate("group-chat").replaceAll("{{self}}", () => self);
}

/**
 * The literal `send_message` call (MCP) or command (CLI) that posts to `to` (`user` or `@name`)
 * in session `sessionId`, as the end of a sentence. Every call names its session, so all of them
 * follow one pattern.
 */
function postCommand(tools: ToolChannel, to: string, sessionId: string): string {
  const session = tools === "mcp" ? `, session_id="${sessionId}"` : ` --session_id ${sessionId}`;
  return renderTemplate(promptTemplate("post-command"), instructionsFlags(tools))
    .replace("{{to}}", () => to)
    .replace("{{session}}", () => session);
}

/**
 * A team chat post that wakes an agent: the `botdepot-team-msg` frame `message`, then a
 * `botdepot-team-reply` frame with the literal call that answers `to` (`user` or `@name`) in
 * session `sessionId` and a request for a one-sentence summary for the user.
 */
export function teamMessage(
  tools: ToolChannel,
  message: string,
  to: string,
  sessionId: string,
): string {
  return promptTemplate("team-message")
    .replace("{{recipient}}", () => (to === "user" ? "the user" : to))
    .replace("{{post}}", () => postCommand(tools, to, sessionId))
    .replace("{{to}}", () => to)
    .replace("{{message}}", () => message);
}

/**
 * The `botdepot-team-join` frame for `member` (`@name`, running in session `sessionId`), with the
 * literal call that posts to it. When `member` is this agent's host, it also gives the call that
 * posts to the user of that session.
 */
export function memberJoin(
  tools: ToolChannel,
  member: string,
  sessionId: string,
  isHost: boolean,
): string {
  return renderTemplate(promptTemplate("team-join"), { host: isHost })
    .replace("{{post_user}}", () => postCommand(tools, "user", sessionId))
    .replace("{{post}}", () => postCommand(tools, member, sessionId))
    .replaceAll("{{member}}", () => member);
}

/** Follows a sent message in the `send_message` result, so the agent does not write it again. */
export function sentMessageNote(): string {
  return promptTemplate("sent-message");
}
