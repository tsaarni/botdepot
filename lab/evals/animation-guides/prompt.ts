/** What a model is asked in the animation eval, the guides that agents get and a brief, and how its answer is read. */
import {
  type FigureSource,
  parseFigureContent,
} from "../../../src/server/documents/figure-source.ts";
import { getGuide } from "../../../src/server/prompts/guides.ts";
import type { Brief, Round } from "../shared/figures.ts";
import type { Checked } from "./check.ts";

function guide(topic: string): string {
  const found = getGuide(topic);
  if (!found) throw new Error(`There is no guide "${topic}".`);
  return `<guide name="${topic}">\n${found.content}\n</guide>`;
}

export const SYSTEM =
  "You write animations that explain something, and strictly follow the guides you are given. Answer only with the code blocks of the figure.";

const firstPrompt = (brief: Brief) =>
  [
    "Write an animation for the brief below. Follow the guides, and aim for no findings from the check on the first try.",
    guide("agent-animation"),
    guide("agent-diagram"),
    `<brief>\n${brief.prompt}\n</brief>`,
    "Answer with the content of the `<Diagram>` tag: a ```js block, and before it a ```json block when the figure starts from a diagram. Write nothing outside these blocks.",
  ].join("\n\n");

const fixPrompt = (brief: Brief, answer: string, findings: Checked["diagnostics"]) =>
  [
    firstPrompt(brief),
    `<previous_answer>\n${answer}\n</previous_answer>`,
    `The check of the previous answer reports:\n${findings.map(({ severity, message }) => `- ${severity}: ${message}`).join("\n")}`,
    "Fix each of these, and answer with the complete figure.",
  ].join("\n\n");

/** The request for an animation, or for a better one than in the round before. */
export const promptFor = (brief: Brief, last: Round<Checked> | undefined) =>
  last
    ? fixPrompt(brief, last.checked.attempt.figure || last.reply.text, last.checked.diagnostics)
    : firstPrompt(brief);

/** The figure in a model's answer, also from inside a `<Diagram>` tag or with text around it. */
export function figureOf(answer: string) {
  const inside = /^~~~+ *mdx?\n([\s\S]*?)^~~~+ *$/m.exec(answer)?.[1] ?? answer;
  const { source, diagnostics } = parseFigureContent(inside);
  return { source, diagnostics: diagnostics.filter(({ code }) => code !== "TEXT_OUTSIDE_BLOCK") };
}

/** A figure as its code blocks, which is how it is saved. */
export const written = ({ json, js }: FigureSource) =>
  [
    json !== undefined && `\`\`\`json\n${json}\n\`\`\``,
    js !== undefined && `\`\`\`js\n${js}\n\`\`\``,
  ]
    .filter(Boolean)
    .join("\n\n");
