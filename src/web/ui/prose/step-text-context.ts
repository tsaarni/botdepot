/** How a diagram embed renders a step's compiled text, given by the Markdown that holds it. */
import { createContext, type ReactNode } from "react";
import type { MarkdownNode } from "../../../protocol/ws-ui.ts";

/**
 * Renders a step's text tree as compact Markdown, or `text`, the step as written, when the tree
 * fails. The Markdown renderer provides it, since it also renders the diagram embeds; without a
 * provider a step shows `text`.
 */
export const StepTextContext = createContext<(tree: MarkdownNode, text: string) => ReactNode>(
  (_tree, text) => text,
);
