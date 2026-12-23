/** Reads the content of a figure: Markdown code blocks with its diagram, its script, or both. */
import remarkParse from "remark-parse";
import { unified } from "unified";
import type { ArtifactDiagnostic } from "../../protocol/ws-ui.ts";

/** A figure's code blocks by language. */
export interface FigureSource {
  /** The diagram. */
  json?: string;
  /** The script that moves it, which makes the figure an animation. */
  js?: string;
}

/** What a figure holds, and what is wrong with its blocks; all diagnostics are errors. */
export interface FigureContent {
  source: FigureSource;
  diagnostics: ArtifactDiagnostic[];
}

/** The fields of a Markdown syntax tree node that the reader uses. */
interface ContentNode {
  type: string;
  lang?: string | null;
  value?: string;
}

/** Read a figure from the Markdown nodes it holds. */
export function readFigureContent(nodes: readonly ContentNode[]): FigureContent {
  const source: FigureSource = {};
  const diagnostics: ArtifactDiagnostic[] = [];
  const error = (code: string, message: string) =>
    diagnostics.push({ severity: "error", code, message });
  const content = nodes.filter((n) => n.type !== "text" || n.value?.trim());
  // An indented block has no language and is mostly JSON written without a fence.
  const blocks = content.filter((n) => n.type === "code");
  if (!blocks.some((b) => b.lang)) {
    error(
      "NO_BLOCK",
      "The figure has no code block with a language. Put a diagram's JSON in a ```json block and an animation's steps in a ```js block.",
    );
    return { source, diagnostics };
  }
  for (const { lang, value = "" } of blocks) {
    if (lang !== "json" && lang !== "js") {
      const found = lang ? `not \`\`\`${lang}` : "and one block names no language";
      error("BLOCK_LANGUAGE", `A figure takes one \`\`\`json and one \`\`\`js block, ${found}.`);
    } else if (source[lang] !== undefined) {
      error("BLOCK_REPEATED", `The figure has more than one \`\`\`${lang} block. Keep one.`);
    } else {
      source[lang] = value;
      if (!value.trim()) error("BLOCK_EMPTY", `The \`\`\`${lang} block is empty.`);
    }
  }
  if (blocks.length < content.length) {
    error(
      "TEXT_OUTSIDE_BLOCK",
      "The figure has text outside its code blocks, which would not show. Move it to the caption or remove it.",
    );
  }
  return { source, diagnostics };
}

const parser = unified().use(remarkParse).freeze();

/** Read a figure from Markdown text. */
export function parseFigureContent(text: string): FigureContent {
  return readFigureContent(parser.parse(text).children);
}
