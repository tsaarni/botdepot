/** The contract between the server's document export and the page renderer built from `src/web/document-page/`. */
import type { CompiledBlock } from "../protocol/ws-ui.ts";

/** A compiled document as HTML that needs no script. */
export interface RenderedDocument {
  /** What goes inside `<body>`. */
  body: string;
  /** Attributes the stylesheet needs on `<html>`: the theme and the root typography. */
  rootAttributes: Record<string, string>;
  /** The blocks that could not be rendered, by index, and why. The body shows their source. */
  failed: { block: number; message: string }[];
}

/** What the built renderer module exports. */
export interface DocumentPageRenderer {
  /** Renders the document at `path`, which its relative links start from. */
  renderDocument: (path: string, blocks: CompiledBlock[]) => RenderedDocument;
}

/**
 * The scripts a page can have. An element names those it needs in `data-behavior`, separated by
 * spaces: `diagram` and `chart` on the host of a diagram, `code` where a code card's buttons go.
 */
export const PAGE_BEHAVIORS = ["diagram", "chart", "code"] as const;
export type PageBehavior = (typeof PAGE_BEHAVIORS)[number];
