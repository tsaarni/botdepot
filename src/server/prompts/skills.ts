/**
 * The prompt skills BotDepot ships, in the Agent Skills format (`skills/<name>/SKILL.md`), offered
 * as slash commands and expanded into a prompt when sent.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { splitFrontmatter } from "../base/frontmatter.ts";

/** A skill the user can run as `/<name> <arguments>`. */
export interface Skill {
  /** The folder name. */
  name: string;
  description: string;
  /** The `argument-hint` frontmatter field, shown after the command in the menu. */
  argumentHint?: string;
  /** The prompt: the Markdown after the frontmatter. */
  body: string;
}

/**
 * Directory of shipped skills beside this module: `src/server/prompts/skills/` from source,
 * `dist/skills/` from the bundled `dist/server.js` (copied by `vite.server.config.ts`).
 */
const SHIPPED_SKILLS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "skills");

/**
 * Reads a skill's `description` and `argument-hint`; other fields, such as `name` and
 * `disable-model-invocation`, are there for agents when users copy the skill. Throws when
 * `description` or the prompt is missing.
 */
export function parseSkill(folder: string, text: string): Skill {
  const parsed = splitFrontmatter(text);
  const description = parsed?.fields.get("description");
  if (!parsed || !description || !parsed.body) {
    throw new Error(`Skill "${folder}" needs a description and a prompt`);
  }
  const argumentHint = parsed.fields.get("argument-hint");
  return {
    name: folder,
    description,
    ...(argumentHint ? { argumentHint } : {}),
    body: parsed.body,
  };
}

/** The skills BotDepot ships, read once at startup, sorted by name. */
export const SHIPPED_SKILLS: readonly Skill[] = readdirSync(SHIPPED_SKILLS_DIR, {
  withFileTypes: true,
})
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort()
  .map((folder) =>
    parseSkill(folder, readFileSync(path.join(SHIPPED_SKILLS_DIR, folder, "SKILL.md"), "utf8")),
  );

/**
 * The prompt a skill sends for `input`, the text typed after the command: the skill's prompt,
 * then `ARGUMENTS: <input>` when `input` is not empty, as Claude Code does for a skill without
 * placeholders.
 */
export function expandSkill(skill: Skill, input: string): string {
  return input ? `${skill.body}\n\nARGUMENTS: ${input}` : skill.body;
}
