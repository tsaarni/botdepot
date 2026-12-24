/** Node entry that renders compiled documents, and pages of them, as static HTML with the app's own components. */
import * as stylex from "@stylexjs/stylex";
import { renderToStaticMarkup } from "react-dom/server";
import type { CompiledBlock } from "../../protocol/ws-ui.ts";
import type {
  DocumentPageRenderer,
  PageBehavior,
  RenderedDocument,
} from "../../shared/document-page.ts";
import { AppIcon } from "../base/controls/app-icon.tsx";
import { IconAction } from "../base/controls/icon-action.tsx";
import { IdPrefixContext, StaticPageContext } from "../base/static-page.tsx";
import { page } from "../base/style/page.ts";
import { lightTheme, sizes, space, systemTheme, when } from "../base/style/theme.stylex.ts";
import { DocumentContext } from "../data/files/document-context.ts";
import { StepBar } from "../ui/diagram/step-controls.tsx";
import { Markdown } from "../ui/prose/markdown-renderer.tsx";
import { PageContents, withContents } from "./page-contents.tsx";
import { Menu, Neighbors } from "./site-menu.tsx";

export const renderDocument: DocumentPageRenderer["renderDocument"] = (
  path,
  blocks,
  idPrefix = "",
) => {
  const render = (shown: CompiledBlock[]) =>
    renderToStaticMarkup(
      <StaticPageContext value={true}>
        <IdPrefixContext value={idPrefix}>
          <DocumentContext value={{ path }}>
            <Markdown blocks={shown} />
          </DocumentContext>
        </IdPrefixContext>
      </StaticPageContext>,
    );
  const failed: RenderedDocument["failed"] = [];
  let html: string;
  try {
    html = render(blocks);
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
    html = render(shown);
  }
  return { html, failed };
};

export const rootAttributes: DocumentPageRenderer["rootAttributes"] = {
  "data-appearance": "system",
  class: stylex.props(page.root, systemTheme).className ?? "",
};

export const themeAttributes: DocumentPageRenderer["themeAttributes"] = {
  "data-system-theme": stylex.props(systemTheme).className ?? "",
  "data-light-theme": stylex.props(lightTheme).className ?? "",
};

export const renderPage: DocumentPageRenderer["renderPage"] = (articles, menu) => {
  const needs = (mark: string) => articles.some(({ html }) => html.includes(mark));
  const contents = articles.some((article) => article.contents);
  const main = (
    <main
      data-behavior={articles.length > 1 ? ("pages" satisfies PageBehavior) : undefined}
      {...stylex.props(styles.main, menu && styles.beside, contents && styles.wide)}
    >
      {articles.map(({ html, id, windowTitle, contents, previous, next }, i) => (
        <article
          // biome-ignore lint/suspicious/noArrayIndexKey: Articles are positional.
          key={i}
          id={id}
          data-window-title={windowTitle}
          {...stylex.props(styles.article)}
        >
          <div {...stylex.props(contents && withContents.columns)}>
            {/* biome-ignore lint/security/noDangerouslySetInnerHtml: What `renderDocument` made. */}
            <div data-document="" dangerouslySetInnerHTML={{ __html: html }} />
            {contents && <PageContents contents={contents} />}
          </div>
          <Neighbors previous={previous} next={next} />
        </article>
      ))}
    </main>
  );
  return renderToStaticMarkup(
    <>
      {menu ? (
        <div {...stylex.props(styles.site)}>
          <Menu menu={menu} folder={articles.length === 1} />
          {main}
        </div>
      ) : (
        main
      )}
      {needs('data-behavior="code"') && <CodeButtons />}
      {needs('data-step-bar="') && <StepButtons />}
    </>,
  );
};

const nothing = () => {};

/** The buttons that the script puts into every code card, once: a card has only their mark. */
function CodeButtons() {
  return (
    <template data-code-buttons="">
      <span {...stylex.props(styles.codeButtons)}>
        <IconAction icon="wrap" label="" pressed={false} onClick={nothing} />
        <IconAction icon="copy" label="" onClick={nothing} />
      </span>
      <AppIcon name="check" />
    </template>
  );
}

/** The same for the buttons below a figure with steps. */
function StepButtons() {
  return (
    <template data-step-buttons="">
      <StepBar
        active={undefined}
        count={0}
        go={nothing}
        // The script names it for each figure.
        resetLabel=""
        // Every character a count can have, so that the page's fonts hold them.
        countText="0123456789 / steps"
      />
    </template>
  );
}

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
  site: {
    display: { default: "block", "@media (min-width: 1000px)": "flex", [when.print]: "block" },
    alignItems: "flex-start",
  },
  article: { marginBottom: { default: 0, ":not(:last-child)": space.xl2 } },
  wide: { maxWidth: `calc(${sizes.frameWidth} + 232px)` },
  beside: { flexGrow: 1, minWidth: 0 },
  codeButtons: {
    display: { default: "inline-flex", [when.print]: "none" },
    gap: space.xs,
  },
});
