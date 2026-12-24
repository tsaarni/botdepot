/** The contract between the server's document export and the page renderer built from `src/web/document-page/`. */
import type { CompiledBlock } from "../protocol/ws-ui.ts";

/** A compiled document as HTML that needs no script. */
export interface RenderedDocument {
  /** What goes inside `<body>`. */
  body: string;
  /** Attributes the stylesheet needs on `<html>`: the theme and the root typography. */
  rootAttributes: Record<string, string>;
}

/** What the built renderer module exports. */
export interface DocumentPageRenderer {
  /**
   * Renders the document at `path`, which its relative links start from. Throws when a block
   * cannot be rendered.
   */
  renderDocument: (path: string, blocks: CompiledBlock[]) => RenderedDocument;
}
