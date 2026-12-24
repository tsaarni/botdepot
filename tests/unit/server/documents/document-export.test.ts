import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as fontkit from "fontkit";
import {
  documentRenderer,
  exportDocument,
  singleHtmlFile,
} from "../../../../src/server/documents/document-export.ts";
import {
  faceFor,
  type fontFile,
  webFontFaces,
} from "../../../../src/server/documents/font-measure.ts";
import { formatCss, parseCss, usedCss } from "../../../../src/server/documents/page-css.ts";
import type { PageFont } from "../../../../src/server/documents/page-fonts.ts";

const source = `# Static & plain

See [the code](#the-code).

## The code

\`\`\`ts
const answer = 42;
\`\`\`

Euler: $e^{i\\pi} = -1$

<Diagram id="flow">

\`\`\`json
{
  "nodes": {"client": {"box": "Client"}, "server": {"box": "Server"}, "cache": {"box": "Cache"}},
  "grid": ["client server cache"],
  "edges": ["client -> server", "server -> cache"],
  "set": {"cache": {"stepOnly": true}},
  "steps": [{"focus": "client", "text": "It asks."}, {"focus": "server", "text": "It answers."}]
}
\`\`\`

</Diagram>
`;

it("exports a document as HTML that shows without scripts", async () => {
  const page = await exportDocument("docs/static.mdx", `${source}\n<Unknown>x</Unknown>\n`);
  const { body } = page;
  assert.equal(page.title, "Static & plain");
  assert.deepEqual(
    page.problems.map(({ code, line }) => ({ code, line })),
    [{ code: "UNKNOWN_TAG", line: source.split("\n").length + 1 }],
  );
  assert.match(body, /<h2 [^>]*id="the-code"/);
  assert.match(body, /<span[^>]* data-shiki-token[^>]*>const<\/span>/);
  assert.match(body, /<math [^>]*>.*<msup>/s);
  const shadow = body.match(/<template shadowrootmode="open">(.*?)<\/template>/s)?.[1] ?? "";
  assert.match(shadow, /<svg .*Client.*Server/s);
  // Like its shape, the edge to a step-only shape waits for a step.
  assert.match(shadow, /data-id="cache" data-state="absent"/);
  assert.match(shadow, /data-id="server-&gt;cache" data-state="absent"/);
  // The steps show at once, and nothing is left that only a script can work.
  assert.match(body, /It asks\..*It answers\./s);
  assert.doesNotMatch(body, /<script|<button/);

  const { html, sizes } = singleHtmlFile(page);
  assert.match(html, /<title>Static &amp; plain<\/title>/);
  // The page needs no other file.
  assert.deepEqual(html.match(/url\((?!["']?(data:|#|%23))[^)]*\)/g), null);
  assert.equal(sizes.total, Buffer.byteLength(html));
  assert.ok(sizes.total < 120_000, `The page takes ${sizes.total} bytes.`);
});

it("takes the title from the frontmatter, which does not show", async () => {
  const text = "---\ntitle: 'From the top'\n---\n\n# Heading\n\nCall Vec<T> here\n";
  const { title, body, problems } = await exportDocument("a.mdx", text);
  assert.equal(title, "From the top");
  assert.doesNotMatch(body, /From the top/);
  assert.deepEqual(
    problems.map(({ code, line }) => ({ code, line })),
    [{ code: "TAG_NOT_CLOSED", line: 7 }],
  );
  assert.equal((await exportDocument("a.mdx", text, { title: "Given" })).title, "Given");
  // Without fields, `---` lines are thematic breaks.
  assert.match((await exportDocument("a.md", "---\n\nText\n\n---\n")).body, /Text/);
});

it("gives headings with the same text their own ids", async () => {
  const text = "# Setup\n\n> ## Setup\n\n[one](#setup-1) [two](#setup-2)\n";
  const { body } = await exportDocument("a.md", text);
  assert.deepEqual(
    [...body.matchAll(/ id="([^"]*)"/g)].map((match) => match[1]),
    ["setup", "setup-1"],
  );
});

it("shows a block that cannot be rendered as its source, and says which it is", async () => {
  const { renderDocument } = await documentRenderer();
  const block = (index: number, source: string, properties = {}) => ({
    key: String(index),
    index,
    source,
    tree: { type: "root", children: [{ type: "element", tagName: "p", properties, children: [] }] },
  });
  const { body, failed } = renderDocument("a.mdx", [
    block(0, "fine"),
    // React refuses this property's value.
    block(1, "a <b", { dangerouslySetInnerHTML: "x" }),
  ]);
  assert.match(body, /a &lt;b/);
  assert.doesNotMatch(body, /fine/);
  assert.deepEqual(
    failed.map((failure) => failure.block),
    [1],
  );
});

describe("page fonts", () => {
  const families = (fonts: PageFont[]) => [...new Set(fonts.map((font) => font.family))].sort();
  const inter = "Inter Variable";
  const mono = "JetBrains Mono Variable";

  it("leaves out a family nothing uses", async () => {
    assert.deepEqual(families((await exportDocument("a.md", "Text")).fonts), [inter]);
    assert.deepEqual(families((await exportDocument("a.md", "Text `x`")).fonts), [inter, mono]);
    const math = await exportDocument("a.md", "$\\mathscr{L}$");
    assert.ok(families(math.fonts).includes("Temml"));
  });

  it("has every character of the page once, and the weights it uses", async () => {
    const page = await exportDocument(
      "a.mdx",
      `# Přehled **Ω**\n\n1. Жук\n\n<Columns>\n<Panel label="żółć">\n\nx\n\n</Panel>\n</Columns>\n\n\`code ř\`\n\n${source}`,
    );
    const shown = page.body
      .replace(/<style>.*?<\/style>/gs, "")
      .replace(/<math.*?<\/math>/gs, "")
      .replace(/<[^>]*>|&[^;]*;/g, "");
    const has = (family: string, char: string) =>
      page.fonts.filter((font) => {
        const file = fontkit.create(font.data) as ReturnType<typeof fontFile>;
        return font.family === family && file.hasGlyphForCodePoint(char.codePointAt(0) ?? 0);
      }).length;
    // A label in capitals, and the numbers of a list, are not in the HTML.
    for (const char of new Set(`${shown.replace(/\s/g, "")}ŻÓŁĆ0123456789.…`)) {
      if (!faceFor(webFontFaces(inter) ?? [], char)) continue;
      assert.ok(has(inter, char) + has(mono, char) > 0, `No font has ${char}`);
      assert.ok(has(inter, char) < 2, `Two fonts have ${char}`);
    }
    for (const char of "constanswer42codeř") assert.equal(has(mono, char), 1, `mono ${char}`);
    // Bold in a heading is bolder than bold.
    const latin = page.fonts.find((font) => /^inter-latin-standard/.test(font.file));
    assert.match(latin?.face ?? "", /font-weight:400 900/);
  });
});

it("keeps the style rules a page can match, inside their layers and queries", () => {
  const css = `
    @property --size { syntax: "*"; inherits: false }
    @layer a, b;
    @layer b {
      .used { color: var(--ink); content: "}" }
      .gone, .used:hover { color: red }
      @media (width <= 760px) { .used { padding: 0 } .gone { padding: 1px } }
      @media print { .gone { margin: 0 } }
    }
    :root { --ink: var(--deep); --deep: #000; --spare: 1px }
    p > .used:not(.gone):is(.x, .y) { top: 0 }
    table .used { top: 1px }
    .used { animation-name: spin }
    @keyframes spin { to { rotate: 1turn } }
    @keyframes still { to { top: 0 } }`;
  const names = { classes: new Set(["used"]), tags: new Set(["p"]) };
  assert.equal(
    formatCss(usedCss(parseCss(css), names, "")),
    '@layer a, b;@layer b{.used{color:var(--ink);content:"}"}.used:hover{color:red}' +
      "@media (width <= 760px){.used{padding:0}}}:root{--ink:var(--deep);--deep:#000}" +
      "p > .used:not(.gone):is(.x, .y){top:0}.used{animation-name:spin}" +
      "@keyframes spin{to{rotate:1turn}}",
  );
});
