/** Node entry that renders a compiled document as static HTML, with the app's own components. */
import * as stylex from "@stylexjs/stylex";
import { renderToStaticMarkup } from "react-dom/server";
import type { CompiledBlock } from "../../protocol/ws-ui.ts";
import type { DocumentPageRenderer, RenderedDocument } from "../../shared/document-page.ts";
import { StaticPageContext } from "../base/static-page.ts";
import { page } from "../base/style/page.ts";
import { sizes, space, systemTheme } from "../base/style/theme.stylex.ts";
import { DocumentContext } from "../data/files/document-context.ts";
import { Markdown } from "../ui/prose/markdown-renderer.tsx";

export const renderDocument: DocumentPageRenderer["renderDocument"] = (path, blocks) => {
  const render = (shown: CompiledBlock[]) =>
    renderToStaticMarkup(
      <main {...stylex.props(styles.main)}>
        <StaticPageContext value={true}>
          <DocumentContext value={{ path }}>
            <Markdown blocks={shown} />
          </DocumentContext>
        </StaticPageContext>
      </main>,
    );
  const failed: RenderedDocument["failed"] = [];
  let body: string;
  try {
    body = render(blocks);
  } catch {
    // Error boundaries do not run on a server, so trying each block alone finds those that fail.
    const shown = blocks.map((block, index) => {
      try {
        render([block]);
        return block;
      } catch (err) {
        failed.push({ block: index, message: err instanceof Error ? err.message : String(err) });
        return { ...block, tree: sourceTree(block.source) };
      }
    });
    body = render(shown);
  }
  return {
    body,
    rootAttributes: {
      "data-appearance": "system",
      class: stylex.props(page.root, systemTheme).className ?? "",
    },
    failed,
  };
};

/** A block's source as written, in a paragraph, as the app shows a block that fails. */
function sourceTree(source: string): CompiledBlock["tree"] {
  return {
    type: "root",
    children: [
      {
        type: "element",
        tagName: "p",
        properties: { style: "white-space: pre-wrap" },
        children: [{ type: "text", value: source }],
      },
    ],
  };
}

const styles = stylex.create({
  main: {
    maxWidth: sizes.frameWidth,
    marginInline: "auto",
    paddingBlock: space.xl2,
    paddingInline: space.lg,
  },
});
