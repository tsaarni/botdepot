/** Prompts BotDepot sends to agents: `prompts/<name>.md` files whose `{{slot}}` placeholders the code fills in. */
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

/** The prompt `name` with each `{{slot}}` replaced by its value; a slot without a value throws. */
export function renderPrompt(name: string, slots: Record<string, string> = {}): string {
  const text = PROMPTS.get(name);
  if (text === undefined) throw new Error(`No prompt "${name}" in ${PROMPTS_DIR}`);
  return text.replace(/\{\{(\w+)\}\}/g, (_, slot: string) => {
    const value = slots[slot];
    if (value === undefined) throw new Error(`Prompt "${name}" has no value for {{${slot}}}`);
    return value;
  });
}

/** The orientation for connected agents; `tools` picks MCP tools or `botdepot` shell commands. */
export function orientationPrompt(tools: ToolChannel): string {
  return renderPrompt("orientation", { tools: renderPrompt(`orientation-tools-${tools}`) });
}
