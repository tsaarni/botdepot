/** The contract between the server's document export and the page renderer built from `src/web/document-page/`. */
import type { CompiledBlock } from "../protocol/ws-ui.ts";

/** A compiled document as HTML that needs no script. */
export interface RenderedDocument {
  html: string;
  /** The blocks that could not be rendered, by index, and why. The HTML shows their source. */
  failed: { block: number; message: string }[];
}

/** A link to a page of the site, by its title. */
export interface PageLink {
  title: string;
  href: string;
}

/** A document's place on a page. */
export interface PageArticle {
  /** What `renderDocument` made, and what was changed in it since. */
  html: string;
  /** The page's id, for a page with several documents that links and a script show one of. */
  id?: string;
  /** The title the window takes while the script shows this document; needs `id`. */
  windowTitle?: string;
  previous?: PageLink;
  next?: PageLink;
}

/** The menu of a site. */
export interface SiteMenu {
  title?: string;
  /** Where the title leads: the first page. */
  home: string;
  sections: {
    /** Absent for pages outside a section. */
    title?: string;
    pages: (PageLink & { current: boolean })[];
  }[];
}

/** What the built renderer module exports. */
export interface DocumentPageRenderer {
  /**
   * Renders the document at `path`, which its relative links start from. `idPrefix` goes before
   * each id in it.
   */
  renderDocument: (path: string, blocks: CompiledBlock[], idPrefix?: string) => RenderedDocument;
  /** What goes inside `<body>`: the articles, beside a menu when there is one. */
  renderPage: (articles: PageArticle[], menu?: SiteMenu) => string;
  /** Attributes the stylesheet needs on `<html>`: the theme and the root typography. */
  rootAttributes: Record<string, string>;
}

/**
 * The scripts a page can have. An element names those it needs in `data-behavior`, separated by
 * spaces: `diagram` and `chart` on the host of a diagram, `code` where a code card's buttons go,
 * and `pages` around documents of which one shows at a time.
 */
export const PAGE_BEHAVIORS = ["diagram", "chart", "code", "pages"] as const;
export type PageBehavior = (typeof PAGE_BEHAVIORS)[number];
