import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import * as fontkit from "fontkit";
import type { CompiledBlock } from "../../../../src/protocol/ws-ui.ts";
import { LocalFileProvider } from "../../../../src/server/base/local-file-provider.ts";
import {
  faceFor,
  type fontFile,
  webFontFaces,
} from "../../../../src/server/documents/font-measure.ts";
import { colorCode } from "../../../../src/server/documents/page-code.ts";
import {
  type CssItem,
  formatCss,
  parseCss,
  usedCss,
} from "../../../../src/server/documents/page-css.ts";
import type { PageFont } from "../../../../src/server/documents/page-fonts.ts";
import { documentRenderer } from "../../../../src/server/documents/page-renderer.ts";
import { exportSite } from "../../../../src/server/documents/site-export.ts";
import { planDirectory, planFiles } from "../../../../src/server/documents/site-plan.ts";
import { oneFile, siteFolder } from "../../../../src/server/documents/site-writers.ts";

/** A home directory with a project in it, whose documents are in `docs/`. */
let home = "";
const realHome = process.env.HOME;
/** A PNG image of 2 by 1 pixels. */
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAQAAABeK7cBAAAADElEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
before(() => {
  home = mkdtempSync(path.join(os.tmpdir(), "botdepot-export-"));
  for (const dir of ["project/docs", "project/src", "other"])
    mkdirSync(path.join(home, dir), { recursive: true });
  writeFileSync(path.join(home, "project/src/a.ts"), "// one\nconst two = 2;\nlet three;\n");
  writeFileSync(path.join(home, "other/b.ts"), "export {};\n");
  writeFileSync(path.join(home, "project/docs/shot.png"), png);
  process.env.HOME = home;
});
after(() => {
  if (realHome === undefined) delete process.env.HOME;
  else process.env.HOME = realHome;
  rmSync(home, { recursive: true, force: true });
});

/** Exports `text` as the file `name` in the project's `docs/`, into one HTML file. */
async function exportDocument(name: string, text: string, options: { title?: string } = {}) {
  const file = path.join(home, "project/docs", name);
  writeFileSync(file, text);
  const plan = planFiles([file]);
  const writer = oneFile([name]);
  const site = await exportSite(plan, writer, {
    ...options,
    sessionId: "s1",
    provider: new LocalFileProvider(path.join(home, "project")),
  });
  const { files, sizes } = writer.write(site);
  const [page] = site.pages;
  assert.ok(page && files[0]);
  return {
    ...page,
    fonts: site.fonts,
    problems: site.documents[0]?.problems ?? [],
    html: files[0].data.toString("utf8"),
    sizes,
  };
}

const problemsOf = ({ problems }: { problems: { code: string; line: number }[] }) =>
  problems.map(({ code, line }) => `${line} ${code}`);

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
  "steps": [{"focus": "client", "text": "It asks."}, {"focus": "cache", "text": "It answers."}]
}
\`\`\`

</Diagram>

<Excerpt path="../src/a.ts" lines="1-2" />

![Shot](shot.png)
`;

it("exports a document as HTML that shows without scripts", async () => {
  const page = await exportDocument("static.mdx", `${source}\n<Unknown>x</Unknown>\n`);
  const { body } = page;
  assert.equal(page.title, "Static & plain");
  assert.deepEqual(
    page.problems.map(({ code, line }) => ({ code, line })),
    [{ code: "UNKNOWN_TAG", line: source.split("\n").length + 1 }],
  );
  assert.match(body, /<h2 [^>]*id="the-code"/);
  assert.match(body, /<math [^>]*>.*<msup>/s);
  const shadow = body.match(/<template shadowrootmode="open">(.*?)<\/template>/s)?.[1] ?? "";
  assert.match(shadow, /<svg .*Client.*Server/s);
  // Like its shape, the edge to a step-only shape waits for a step.
  assert.match(shadow, /data-id="cache" data-state="absent"/);
  assert.match(shadow, /data-id="server-&gt;cache" data-state="absent"/);
  // The steps show at once, and what only a script can work waits in a template.
  assert.match(body, /It asks\..*It answers\./s);
  assert.doesNotMatch(body.replace(/<template(?! shadow).*?<\/template>/gs, ""), /<button/);

  const { html, sizes } = page;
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

it("shows a block that cannot be rendered as its source, and says where it is", async (t) => {
  const renderer = await documentRenderer();
  const { renderDocument } = renderer;
  t.mock.method(renderer, "renderDocument", (file: string, blocks: CompiledBlock[]) =>
    renderDocument(
      file,
      blocks.map((block) =>
        block.source.startsWith("a <b")
          ? // React refuses this property's value.
            {
              ...block,
              tree: {
                type: "element",
                tagName: "p",
                properties: { ref: "x", dangerouslySetInnerHTML: "x" },
                children: [],
              },
            }
          : block,
      ),
    ),
  );
  const page = await exportDocument("a.md", "Fine\n\na <b\n");
  assert.match(page.body, /Fine.*a &lt;b/s);
  assert.deepEqual(problemsOf(page), ["3 BLOCK_NOT_SHOWN"]);
});

describe("scripts", () => {
  const plain = `# Text

<Diagram id="still">

\`\`\`json
{"nodes": {"a": {"box": "A"}, "b": {"box": "B"}}, "grid": ["a b"], "edges": ["a -> b"]}
\`\`\`

</Diagram>
`;
  const chart = `<Diagram id="run">

\`\`\`json
{"nodes": {"run": {"chart": {"unit": "ms", "series": {"p50": [1, 2]}}, "x": [10, 20]}}, "grid": ["run"]}
\`\`\`

</Diagram>
`;
  const policyOf = (html: string) =>
    html
      .match(/Content-Security-Policy" content="([^"]*)"/)?.[1]
      ?.replaceAll("&#39;", "'")
      .split("; ") ?? [];

  it("leaves scripts out of a page without parts that move", async () => {
    const page = await exportDocument("plain.mdx", plain);
    const { html, sizes } = page;
    assert.doesNotMatch(html, /<script|data-behavior/);
    assert.deepEqual(sizes.scripts, []);
    assert.ok(!policyOf(html).some((rule) => rule.startsWith("script-src")));
  });

  it("adds the scripts a page uses, which its policy allows by hash", async () => {
    const names = async (text: string) => (await exportDocument("a.mdx", text)).scripts;
    assert.deepEqual(await names("```ts\nlet a;\n```\n"), ["code"]);
    assert.deepEqual(await names(chart), ["chart"]);

    const { html, sizes } = await exportDocument("a.mdx", source + chart);
    const scripts = [...html.matchAll(/<script>(.*?)<\/script>/gs)].map(([, code = ""]) => code);
    assert.deepEqual(
      sizes.scripts,
      ["diagram", "steps", "chart", "code"].map((name, i) => ({
        name,
        bytes: Buffer.byteLength(scripts[i] ?? ""),
      })),
    );
    const hashes = scripts.map(
      (code) => `'sha256-${createHash("sha256").update(code).digest("base64")}'`,
    );
    assert.ok(policyOf(html).includes(`script-src ${hashes.join(" ")}`));
  });

  it("allows web images only on a page that has some", async () => {
    const rule = async (text: string) =>
      policyOf((await exportDocument("a.md", text)).html).find((r) => r.startsWith("img-src"));
    assert.equal(await rule("Text\n"), "img-src data:");
    assert.equal(await rule("![](https://a.test/x.png)\n"), "img-src data: https:");
    assert.equal(
      await rule("![](https://a.test/x.png) ![](http://b.test/x.png)\n"),
      "img-src data: http:",
    );
  });

  it("keeps the styles and characters that only a chart's hover shows", async () => {
    const { body, fonts } = await exportDocument("a.mdx", chart);
    for (const name of ["xh", "dot", "tip", "v", "chip", "chip-t"])
      assert.match(body, new RegExp(`\\.hover \\.${name}\\{`));
    const latin = fonts.find(({ family }) => family === "Inter Variable");
    const file = fontkit.create(latin?.data ?? Buffer.of()) as ReturnType<typeof fontFile>;
    // As in "+2 more".
    assert.ok(file.hasGlyphForCodePoint("+".codePointAt(0) ?? 0));
  });

  it("keeps the styles and characters that only a step of an animation shows", async () => {
    const script =
      'box("A", { id: "a" });\nstep("Go", () => { tone("a", "error"); set("a", "9"); });';
    const text = `<Diagram id="d">\n\n\`\`\`js\n${script}\n\`\`\`\n\n</Diagram>\n`;
    const { body, fonts, scripts } = await exportDocument("a.mdx", text);
    assert.deepEqual(scripts, ["animation", "steps"]);
    assert.match(body, /\.tone-error/);
    assert.doesNotMatch(body, /\.tone-warning/);
    const latin = fonts.find(({ family }) => family === "Inter Variable");
    const file = fontkit.create(latin?.data ?? Buffer.of()) as ReturnType<typeof fontFile>;
    assert.ok(file.hasGlyphForCodePoint("9".codePointAt(0) ?? 0));
  });
});

describe("embedded content", () => {
  it("holds the lines of excerpts and workspace images, with paths that hide the home", async () => {
    const page = await exportDocument(
      "a.mdx",
      [
        '<Excerpt path="../src/a.ts" lines="2" />', // 1
        "",
        '<Excerpt path="~/other/b.ts" />', // 3
        "",
        "![Shot](shot.png) ![Web](https://img.test/x.png)", // 5
        "",
        '<Excerpt path="../src/gone.ts" />', // 7
        "",
        `<Excerpt path="${home}/other/gone.ts" /> `, // 9
        "",
        `![Gone](gone.png) ![Else](${home}else/x.png)`, // 11
        "",
        '<Excerpt path="shot.png" />', // 13
        "",
        '<Diagram id="data">', // 15
        "",
        "```json",
        '{"nodes": {"c": {"chart": {"series": {"a": {"y": "a"}}}, "data": "gone.csv"}}, "grid": ["c"]}',
        "```",
        "",
        "</Diagram>",
      ].join("\n"),
    );
    const { body } = page;
    assert.match(body, />src\/a\.ts<.*>2<.*two.*~\/other\/b\.ts/s);
    assert.doesNotMatch(body, /three|Loading/);
    const url = `data:image/png;base64,${png.toString("base64")}`;
    assert.ok(body.includes(` width="2" height="1" src="${url}"`));
    assert.match(body, /src="https:\/\/img\.test\/x\.png"/);
    assert.deepEqual(page.remote, ["https://img.test/x.png"]);
    assert.match(body, /src\/gone\.ts does not exist/);
    assert.match(body, /Image not found: gone\.png/);
    // Another directory whose name starts like the home keeps its name.
    assert.ok(body.includes(`Image not found: ${home}else/x.png`));
    assert.ok(!body.replace(`${home}else`, "").includes(home), "The page names the home.");
    assert.deepEqual(problemsOf(page).slice(0, 5), [
      "7 EXCERPT",
      "9 EXCERPT",
      "11 IMAGE",
      "11 IMAGE",
      "13 EXCERPT",
    ]);
    assert.ok(page.problems.some(({ line }) => line === 15));
    assert.equal(page.sizes.images, url.length);
  });

  it("keeps the links that work on the page, and the text of the others", async () => {
    const page = await exportDocument(
      "a.mdx",
      [
        "# A & B",
        "",
        "[web](https://x.test/y), [mail](mailto:a@x.test), [`code`](../src/a.ts#L1), [ui](#ui:dock)",
        "",
        "[loose](#a-b), [figure](#Flow), [node](#flow--c), [nowhere](#nowhere)",
        "",
        '<Diagram id="flow">',
        "",
        "```json",
        '{"nodes": {"c": "[in](#a-b)", "d": "[out](../src/a.ts)"}, "grid": ["c d"], "steps": [{"focus": "c", "text": "[step](#a-b) [file](../src/a.ts)"}]}',
        "```",
        "",
        "</Diagram>",
      ].join("\n"),
    );
    assert.deepEqual(
      [...page.body.matchAll(/<a [^>]*href="([^"]*)"/g)].map((match) => match[1]),
      ["https://x.test/y", "mailto:a@x.test", "#a--b", "#flow", "#flow", "#a--b", "#a--b"],
    );
    assert.match(page.body, /<code[^>]*>code<\/code>, ui/);
    assert.match(page.body, / id="a--b".* id="flow"/s);
    assert.match(page.body, /<text class="t [^>]*>out</);
    assert.deepEqual(problemsOf(page), ["5 LINK"]);
  });
});

it("colors code with a class for each look, in both themes", () => {
  const token = (look: string, text: string, classes = "") =>
    `<span data-shiki-token=""${classes && ` class="${classes}"`} style="${look}">${text}</span>`;
  const [plain, red] = ["--sd:#eee;--sl:#111", "--sd:#f00;--sl:#a00;font-style:italic"];
  const line = [
    token(plain, "("),
    token(red, "let"),
    token(plain, " "),
    token(plain, "a"),
    token(red, "b"),
    token(plain, "c"),
    token(plain, "d", "kept"),
    token(red, "e"),
    token(plain, "f"),
  ].join("");
  // An italic look stays off the line's element, where the other runs would inherit it.
  assert.deepEqual(
    colorCode([`<b>${token(red, "a")}${token(plain, "b")}${token(red, "c")}</b>`]).bodies,
    ['<b class="k1"><span class="k2">a</span>b<span class="k2">c</span></b>'],
  );
  const { bodies, css } = colorCode([
    `<b class="x">${line}</b>`,
    `<b><span data-shiki-token="">t</span></b>`,
  ]);
  assert.equal(
    bodies.join(""),
    '<b class="k1 x">(<span class="k2">let </span>a<span class="k2">b</span>c' +
      '<span class="kept">d</span><span class="k2">e</span>f</b><b>t</b>',
  );
  // The theme of the page picks one, which is light in print.
  assert.equal(
    css,
    ".k1{color:light-dark(#111,#eee)}.k2{color:light-dark(#a00,#f00);font-style:italic}",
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
      .replace(/<(style|script)\b.*?<\/\1>/gs, "")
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

it("has no style rule that changes a font only at times, which the fonts would not cover", async () => {
  const { css } = await documentRenderer();
  const found: string[] = [];
  const look = (items: readonly CssItem[], sometimes: string) => {
    for (const item of items) {
      if (typeof item === "string") {
        if (sometimes && /^font(-family|-weight)?\s*:/.test(item))
          found.push(`${sometimes} ${item}`);
      } else if (item.prelude.startsWith("@")) {
        look(item.items, /^@(layer|supports)/.test(item.prelude) ? sometimes : item.prelude);
      } else {
        // `:not(#\\#)` only raises the weight of a StyleX rule.
        const selector = item.prelude.replace(/:not\(#\\#\)|:root|:where\([^)]*\)/g, "");
        look(item.items, sometimes || (/:|\[/.test(selector) ? item.prelude : ""));
      }
    }
  };
  look(css, "");
  assert.deepEqual(found, []);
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

describe("sites", () => {
  /** Writes `files` below a new directory of the home, and gives its path and a file provider. */
  function project(files: Record<string, string | Buffer>) {
    const root = mkdtempSync(path.join(home, "site-"));
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(path.join(root, path.dirname(name)), { recursive: true });
      writeFileSync(path.join(root, name), content);
    }
    return { root, provider: new LocalFileProvider(root) };
  }
  const orderOf = (plan: { sections: { title?: string; documents: string[] }[] }) =>
    plan.sections.map(({ title, documents }) => [title ?? "", ...documents]);

  async function exportDirectory(files: Record<string, string | Buffer>, layout = siteFolder) {
    const { root, provider } = project(files);
    const plan = await planDirectory(provider, root);
    const writer = layout(
      plan.sections.flatMap(({ documents }) => documents),
      plan.url,
    );
    const site = await exportSite(plan, writer, { provider });
    const written = writer.write(site);
    return {
      root,
      provider,
      site,
      paths: written.files.map((file) => file.path),
      read: (name: string) =>
        written.files.find((file) => file.path === name)?.data.toString("utf8") ?? "",
    };
  }

  it("orders the pages by index, name, and directory when `site.yaml` does not", async () => {
    const { root, provider } = project({
      "zebra.md": "",
      "README.md": "",
      "part-10.md": "",
      "part-2.md": "",
      "guide/install.mdx": "",
      "guide/index.md": "",
      "api/a.md": "",
      "notes.txt": "",
      ".hidden/a.md": "",
      "node_modules/x/README.md": "",
      "out/old.md": "",
    });
    const plan = await planDirectory(provider, root, path.join(root, "out"));
    assert.deepEqual(orderOf(plan), [
      ["", "README.md", "part-2.md", "part-10.md", "zebra.md"],
      ["api", "api/a.md"],
      ["guide", "guide/index.md", "guide/install.mdx"],
    ]);
    assert.deepEqual(plan.problems, []);
  });

  it("follows `nav`, and reports what it misses and what it leaves out", async () => {
    const { root, provider } = project({
      "site.yaml":
        "title: Docs\nrepository: https://git.test/o/r.git\ncolour: red\nnav:\n  - b.md\n  - Guide:\n      - ./a.md\n      - gone.md\n",
      "a.md": "",
      "b.md": "",
      "c.md": "",
    });
    const plan = await planDirectory(provider, root);
    assert.deepEqual(orderOf(plan), [
      ["", "b.md"],
      ["Guide", "a.md"],
    ]);
    assert.equal(plan.title, "Docs");
    assert.equal(plan.repository, "https://git.test/o/r");
    assert.deepEqual(
      plan.problems.map(({ severity, message }) => `${severity} ${message.split(",")[0]}`),
      [
        "warning site.yaml has `colour`",
        "error `nav` names gone.md",
        "warning `nav` leaves out c.md",
      ],
    );
  });

  const linked = {
    "README.md":
      "# Home\n\n[in](guide/install.mdx#the-first-step) [dir](guide) [self](#home) [bad](guide/install.mdx#nope) [web](https://x.test/)\n\n![](shot.png)\n",
    "guide/index.md": "# Guide\n",
    "guide/install.mdx":
      "# Install\n\n## The first: step\n\n[up](../README.md) [here](#install)\n\n![](../shot.png)\n\n```ts\nlet a;\n```\n",
    "shot.png": png,
  };
  const headOf = (html: string) =>
    Object.fromEntries(
      [
        ...html.matchAll(
          /<(?:meta|link) (?:name|property|rel)="([^"]*)" (?:content|href)="([^"]*)"/g,
        ),
      ].map(([, name, value]) => [name, value]),
    );

  it("tells the web where its pages are and what they are about", async () => {
    const files = {
      "index.md": "---\ntitle: Start\nsummary: What it is.\n---\n\nText\n",
      "a b/README.md": `# Part\n\n> [!NOTE]\n\n- item\n\n${"Longer than a line. ".repeat(12)}\n`,
      "none.md": "# Nothing\n",
    };
    const { paths, read } = await exportDirectory({
      ...files,
      "site.yaml": "title: Docs\nurl: https://x.test/docs?a\nlang: pt-BR\n",
    });
    assert.deepEqual(
      [...read("sitemap.xml").matchAll(/<loc>(.*?)<\/loc>/g)].map(([, address]) => address),
      ["https://x.test/docs/", "https://x.test/docs/none.html", "https://x.test/docs/a%20b/"],
    );
    const start = headOf(read("index.html"));
    assert.equal(start.description, "What it is.");
    assert.equal(start.canonical, "https://x.test/docs/");
    assert.equal(start["og:title"], "Start");
    assert.match(read("index.html"), /<html lang="pt-BR"/);
    const { description = "" } = headOf(read("a b/index.html"));
    assert.match(description, /^Longer than a line\. .*…$/);
    assert.ok(description.length <= 161);
    assert.equal(headOf(read("none.html")).description, undefined);

    // A server shows it for an address at any depth, so its addresses do not start from the page.
    const missing = read("404.html");
    assert.equal(headOf(missing).canonical, undefined);
    for (const [, to = ""] of missing.matchAll(/ (?:href|src)="([^"#]+)"/g)) {
      assert.ok(to.startsWith("/docs/"), to);
      assert.ok(paths.includes(decodeURIComponent(to.slice(6))), to);
    }

    const local = await exportDirectory(files);
    assert.ok(!local.paths.includes("sitemap.xml"));
    assert.equal(headOf(local.read("index.html")).canonical, undefined);
  });

  const linksOf = (html: string) =>
    Object.fromEntries(
      [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([a-z]+)<\/a>/g)].map(([, to, name]) => [
        name,
        to,
      ]),
    );

  it("links the pages of a folder by relative addresses, and writes shared assets once", async () => {
    const { root, paths, read, site } = await exportDirectory(linked);
    const pages = ["index.html", "guide/index.html", "guide/install.html"];
    assert.deepEqual(paths.slice(0, 3), pages);
    assert.deepEqual(linksOf(read("index.html")), {
      in: "guide/install.html#the-first-step",
      dir: "guide/index.html",
      self: "#home",
      bad: "guide/install.html",
      web: "https://x.test/",
    });
    assert.deepEqual(linksOf(read("guide/install.html")), {
      up: "../index.html",
      here: "#install",
    });
    assert.deepEqual(site.documents.map(problemsOf), [["3 LINK"], [], []]);
    // Only links to the web open a new tab.
    assert.deepEqual(
      [...read("index.html").matchAll(/<a [^>]*target="_blank"[^>]*>/g)].map(
        ([tag]) => tag.match(/href="([^"]*)"/)?.[1],
      ),
      ["https://x.test/"],
    );
    const name = path.basename(root);
    assert.match(read("guide/install.html"), new RegExp(`<title>Install · ${name}</title>`));
    assert.match(read("index.html"), new RegExp(`<aside[^>]*><a [^>]*>${name}</a>`));

    // One stylesheet, one image, and one script, though two pages have the image.
    assert.equal(paths[3], "404.html");
    const assets = paths.slice(4).map((file) => file.replace(/-[0-9a-f]{8}\./, "."));
    assert.deepEqual(assets.filter((file) => !file.endsWith(".woff2")).sort(), [
      "assets/code.js",
      "assets/menu.js",
      "assets/search-index.js",
      "assets/search.js",
      "assets/shot.png",
      "assets/site.css",
      "assets/theme.js",
    ]);
    // Every address on a page leads to a file of the export, from where the page is.
    for (const page of pages) {
      const html = read(page);
      const addresses = [...html.matchAll(/ (?:href|src)="(?!https:)([^"#]+)[^"]*"/g)].map(
        ([, to]) => to,
      );
      assert.ok(addresses.length > 3);
      for (const to of addresses)
        assert.ok(paths.includes(path.posix.join(path.posix.dirname(page), to ?? "")), to);
    }
    const css = read(paths.find((file) => file.endsWith(".css")) ?? "");
    for (const [, font] of css.matchAll(/url\(["']?([^)"']+\.woff2)/g))
      assert.ok(paths.includes(`assets/${font}`), font);
  });

  it("gives each document of one file its own ids, which the links use", async () => {
    const { read } = await exportDirectory(linked, oneFile);
    const html = read("");
    const links = linksOf(html);
    assert.equal(links.in, "#guide-install--the-first-step");
    assert.equal(links.dir, "#guide");
    assert.equal(links.here, "#guide-install--install");
    const ids = [...html.matchAll(/ id="([^"]*)"/g)].map(([, id]) => id);
    assert.equal(new Set(ids).size, ids.length);
    for (const [, id] of html.matchAll(/ href="#([^"]*)"/g)) assert.ok(ids.includes(id), id);
  });

  it("links to source files at the exported commit when `site.yaml` names the repository", async () => {
    const files = {
      "docs/site.yaml": "repository: https://git.test/o/r\n",
      "docs/a.md":
        "[lines](../src/a%20b.ts#L2-L3) [dir](../src) [new](../new.ts) [out](../../project/src/a.ts)\n",
      "src/a b.ts": "1\n2\n3\n",
    };
    const { root, provider } = project(files);
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        ["-c", "user.name=T", "-c", "user.email=t@x.test", "-c", "commit.gpgsign=false", ...args],
        { cwd: root, encoding: "utf8" },
      ).trim();
    git("init", "-q");
    git("add", ".");
    git("commit", "-qm", "One");
    const commit = git("rev-parse", "HEAD");
    writeFileSync(path.join(root, "new.ts"), "");
    const plan = await planDirectory(provider, path.join(root, "docs"));
    const site = await exportSite(plan, siteFolder(["a.md"]), { provider });
    assert.deepEqual(linksOf(site.pages[0]?.body ?? ""), {
      lines: `https://git.test/o/r/blob/${commit}/src/a%20b.ts#L2-L3`,
      dir: `https://git.test/o/r/tree/${commit}/src`,
    });
    assert.deepEqual(site.documents.map(problemsOf), [["1 LINK"]]);
  });
});
