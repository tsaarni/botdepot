/** Unit tests for converting pasted HTML lists (`<ul>`/`<ol>`) into Markdown. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type HtmlNodeLike,
  nodeListToMarkdown,
} from "../../../../../src/web/features/composer/paste-list.ts";

function text(value: string): HtmlNodeLike {
  return { nodeType: 3, textContent: value, childNodes: [] };
}

function el(
  tagName: string,
  children: (HtmlNodeLike | string)[] = [],
  attrs: Record<string, string> = {},
): HtmlNodeLike {
  return {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    childNodes: children.map((c) => (typeof c === "string" ? text(c) : c)),
    getAttribute: (name: string) => attrs[name] ?? null,
  };
}

describe("nodeListToMarkdown", () => {
  it("returns undefined when the HTML contains no lists", () => {
    assert.equal(nodeListToMarkdown(el("body", [el("p", ["just text"])])), undefined);
    assert.equal(nodeListToMarkdown(el("body", [el("ul", [])])), undefined);
  });

  it("converts bullet and numbered lists, including start attributes", () => {
    const root = el("body", [
      el("ul", ["\n  ", el("li", ["First"]), "\n  ", el("li", ["Second"]), "\n"]),
      el("ol", [el("li", ["Third"]), el("li", ["Fourth"])], { start: "3" }),
    ]);
    assert.equal(nodeListToMarkdown(root), "- First\n- Second\n\n3. Third\n4. Fourth");
  });

  it("handles MS Teams style wrappers (div/span inside li) and surrounding paragraphs", () => {
    const root = el("body", [
      el("p", ["Action items:"]),
      el("ul", [
        el("li", [el("div", [el("span", ["Check\u00a0logs"])])]),
        el("li", [el("div", [el("span", ["Restart service"])])]),
      ]),
      el("p", ["Thanks"]),
    ]);
    assert.equal(
      nodeListToMarkdown(root),
      "Action items:\n\n- Check logs\n- Restart service\n\nThanks",
    );
  });

  it("preserves nested lists inside li and Google Docs sibling sublists", () => {
    const nested = el("body", [
      el("ul", [
        el("li", ["Parent", el("ul", [el("li", ["Child A"]), el("li", ["Child B"])])]),
        el("li", ["Next"]),
      ]),
    ]);
    assert.equal(nodeListToMarkdown(nested), "- Parent\n  - Child A\n  - Child B\n- Next");

    const googleDocs = el("body", [
      el("b", [
        el("ul", [
          el("li", [el("p", ["Top"])]),
          el("ol", [el("li", [el("p", ["Sub one"])]), el("li", [el("p", ["Sub two"])])]),
        ]),
      ]),
    ]);
    assert.equal(nodeListToMarkdown(googleDocs), "- Top\n  1. Sub one\n  2. Sub two");
  });

  it("ignores style/script tags and preserves line breaks inside items", () => {
    const root = el("body", [
      el("style", [".x { color: red; }"]),
      el("ul", [el("li", ["Line one", el("br"), "Line two"])]),
    ]);
    assert.equal(nodeListToMarkdown(root), "- Line one\n  Line two");
  });
});
