/** What a rendered document says: its sections as plain text, for the search, the contents, and the description of a page. */
import { fromHtml } from "hast-util-from-html";
import { type PageSection, pageSections } from "../../shared/site-search.ts";

type Root = ReturnType<typeof fromHtml>;
type HastNode = Root | Root["children"][number];

export interface PageText {
  sections: PageSection[];
  /** The first paragraph with text; empty without one. */
  paragraph: string;
}

export function pageText(html: string): PageText {
  const root = fromHtml(html, { fragment: true });
  const paragraph = firstParagraph(root);
  return { sections: sectionsOf(root), paragraph: paragraph ? plainText(paragraph) : "" };
}

function sectionsOf(root: HastNode): PageSection[] {
  return pageSections<HastNode>(root, (node) => {
    if (node.type === "text") return node.value;
    if (node.type === "root") return { tag: "div", id: "", children: node.children };
    if (node.type !== "element") return undefined;
    const { id, dataLineGutter } = node.properties;
    return {
      tag: node.tagName,
      id: typeof id === "string" ? id : "",
      hidden: dataLineGutter !== undefined,
      children: node.children,
    };
  });
}

const plainText = (node: HastNode) => sectionsOf(node)[0]?.text ?? "";

/** Parts whose paragraphs do not introduce the page. An alert, with the role `note`, is another. */
const ASIDE = new Set(["blockquote", "figure", "ol", "table", "ul"]);

function firstParagraph(node: HastNode): HastNode | undefined {
  if (node.type === "element" && node.tagName === "p" && plainText(node)) return node;
  if (node.type !== "element" && node.type !== "root") return undefined;
  if (node.type === "element" && (ASIDE.has(node.tagName) || node.properties.role === "note"))
    return undefined;
  for (const child of node.children) {
    const found = firstParagraph(child);
    if (found) return found;
  }
  return undefined;
}

const DESCRIPTION_LENGTH = 160;

/** `text` cut at a word, as long as search engines show a description. */
export function shortDescription(text: string): string {
  if (text.length <= DESCRIPTION_LENGTH) return text;
  const cut = text.slice(0, DESCRIPTION_LENGTH);
  const space = cut.lastIndexOf(" ");
  return `${cut.slice(0, space > 0 ? space : undefined).replace(/[\s,;:.]+$/, "")}…`;
}
