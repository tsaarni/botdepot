import assert from "node:assert/strict";
import { it } from "node:test";
import {
  exportDocument,
  singleHtmlFile,
} from "../../../../src/server/documents/document-export.ts";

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

  assert.deepEqual([...new Set(page.fonts.map((font) => font.family))].sort(), [
    "Inter Variable",
    "JetBrains Mono Variable",
    "Temml",
  ]);
  const html = singleHtmlFile(page);
  assert.match(html, /<title>Static &amp; plain<\/title>/);
  assert.equal(html.match(/url\(["']?data:font\/woff2/g)?.length, page.fonts.length);
  // The page needs no other file.
  assert.deepEqual(html.match(/url\((?!["']?(data:|#|%23))[^)]*\)/g), null);
});
