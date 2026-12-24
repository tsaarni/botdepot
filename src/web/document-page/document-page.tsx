/** Node entry that renders a compiled document as static HTML, with the app's own components. */
import * as stylex from "@stylexjs/stylex";
import { renderToStaticMarkup } from "react-dom/server";
import type { DocumentPageRenderer } from "../../shared/document-page.ts";
import { StaticPageContext } from "../base/static-page.ts";
import { page } from "../base/style/page.ts";
import { sizes, space, systemTheme } from "../base/style/theme.stylex.ts";
import { DocumentContext } from "../data/files/document-context.ts";
import { Markdown } from "../ui/prose/markdown-renderer.tsx";

export const renderDocument: DocumentPageRenderer["renderDocument"] = (path, blocks) => ({
  body: renderToStaticMarkup(
    <main {...stylex.props(styles.main)}>
      <StaticPageContext value={true}>
        <DocumentContext value={{ path }}>
          <Markdown blocks={blocks} />
        </DocumentContext>
      </StaticPageContext>
    </main>,
  ),
  rootAttributes: {
    "data-appearance": "system",
    class: stylex.props(page.root, systemTheme).className ?? "",
  },
});

const styles = stylex.create({
  main: {
    maxWidth: sizes.frameWidth,
    marginInline: "auto",
    paddingBlock: space.xl2,
    paddingInline: space.lg,
  },
});
