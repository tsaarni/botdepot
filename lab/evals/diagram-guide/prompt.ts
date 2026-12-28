/** What a model is asked in the diagram eval: the guide that agents get, and a brief. */

import { getGuide } from "../../../src/server/prompts/guides.ts";
import type { Brief, Round } from "../shared/figures.ts";
import type { Checked } from "./check.ts";

export const SYSTEM =
  "You author diagrams strictly following the provided guide. Output only the requested fenced code block(s).";

function firstPrompt(brief: Brief): string {
  const guide = getGuide("agent-diagram");
  if (!guide) throw new Error('There is no guide "agent-diagram".');
  const steps = brief.fields.get("steps") === "true" ? ' Put the steps in its "steps" array.' : "";
  return [
    "You are authoring a diagram following the guide below. Follow the guide strictly and aim for zero diagnostics on the first try.",
    `<guide>\n${guide.content}\n</guide>`,
    `<brief>\n${brief.prompt}\n</brief>`,
    `Output the diagram as a single \`\`\`json fenced code block containing only the JSON object.${steps}\nDo not include any extra commentary outside the code block(s).`,
  ].join("\n\n");
}

/** The request for a diagram, or for a better one than in the round before. */
export function promptFor(brief: Brief, last: Round<Checked> | undefined): string {
  if (!last) return firstPrompt(brief);
  const { source, diagnostics } = last.checked;
  const findings = diagnostics.map((d) => `- [${d.severity}] ${d.code}: ${d.message}`);
  return [
    firstPrompt(brief),
    `<previous_attempt>\n\`\`\`json\n${source}\n\`\`\`\nCompiler diagnostics to fix:\n${findings.join("\n")}\n</previous_attempt>`,
    "Fix every diagnostic above and output the complete updated diagram.",
  ].join("\n\n");
}

/** The diagram's JSON in an answer: its code block, or else all of it. */
export const sourceIn = (answer: string) =>
  (/```(?:json)?\s*\n([\s\S]*?)```/i.exec(answer)?.[1] ?? answer).trim();
