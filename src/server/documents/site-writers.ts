/** The two forms of an exported site: one HTML file with everything inside, and a folder of pages that share their assets. */
import { createHash } from "node:crypto";
import path from "node:path";
import { headingSlug } from "../../document/anchors.ts";
import type { ArtifactDiagnostic } from "../../protocol/ws-ui.ts";
import { INDEX_LETTERS, type IndexedPage, packWords, wordLists } from "../../shared/site-search.ts";
import type { PageScript } from "./page-renderer.ts";
import { type ExportedSite, NOT_FOUND, type SiteLayout, type SitePage } from "./site-export.ts";
import { indexRank } from "./site-plan.ts";

/** How many bytes each part takes, in one file with fonts and images in base64. */
export interface SiteSizes {
  /** The HTML of the pages, without images and data. */
  pages: number;
  /** What the scripts know of the diagrams, such as the values of a chart. */
  data: number;
  images: number;
  styles: number;
  /** By file, in the order of the site's fonts. */
  fonts: { family: string; bytes: number }[];
  scripts: { name: string; bytes: number }[];
  /** The index of the search, which loads when the reader searches. */
  search: number;
  total: number;
}

export interface WrittenSite {
  /** Paths from the output folder, with `/`; the one file's is empty. */
  files: { path: string; data: Buffer }[];
  sizes: SiteSizes;
}

export interface SiteWriter extends SiteLayout {
  /** What went wrong with the names of the pages. */
  problems: ArtifactDiagnostic[];
  /** The output of a site that was exported with this layout. */
  write: (site: ExportedSite) => WrittenSite;
}

/**
 * One HTML file that needs no other. Several documents follow each other in it, each with an id
 * made of its path, and a script shows one at a time. The policy of the page lets the browser run
 * only its own scripts.
 */
export function oneFile(documents: readonly string[]): SiteWriter {
  const ids = pageIds(documents);
  const alone = documents.length === 1;
  const idOf = (document: string) => ids.get(document) ?? "";
  const idPrefix = (document: string) => (alone ? "" : `${idOf(document)}--`);
  return {
    together: true,
    idPrefix,
    pageHref: (_from, to, anchor) =>
      `#${encodeURIComponent(anchor === undefined ? idOf(to) : idPrefix(to) + anchor)}`,
    imageSrc: (_from, { type, data }) =>
      `data:${type};base64,${Buffer.from(data).toString("base64")}`,
    search: () => () => ({}),
    problems: [],
    write: (site) => {
      const page = site.pages[0] as SitePage;
      const { css, fonts, scripts } = site;
      const faces = fonts.map(({ face, file, data }) =>
        face.replace(file, `data:font/woff2;base64,${data.toString("base64")}`),
      );
      const hashes = scripts.map(
        ({ code }) => `'sha256-${createHash("sha256").update(code).digest("base64")}'`,
      );
      const html = pageHtml(site, page, {
        policy: [
          "style-src 'unsafe-inline'",
          "font-src data:",
          `img-src data:${webImages(page)}`,
          ...(hashes.length ? [`script-src ${hashes.join(" ")}`] : []),
        ],
        styles: `<style>${faces.join("")}${css}</style>`,
        script: (name) => `<script>${scripts.find((one) => one.name === name)?.code}</script>`,
      });
      const images = [...page.body.matchAll(/ src="(data:[^"]*)"/g)].reduce(
        (sum, [, src = ""]) => sum + src.length,
        0,
      );
      const data = dataSize(page.body);
      return {
        files: [{ path: "", data: Buffer.from(html, "utf8") }],
        sizes: {
          pages: Buffer.byteLength(page.body) - images - data,
          data,
          images,
          styles: Buffer.byteLength(css),
          fonts: fonts.map(({ family }, i) => ({
            family,
            bytes: Buffer.byteLength(faces[i] ?? ""),
          })),
          scripts: scripts.map(scriptSize),
          search: 0,
          total: Buffer.byteLength(html),
        },
      };
    },
  };
}

/** Where the assets of a site folder are. Their names hold a hash of the content. */
const ASSETS = "assets";

/**
 * A folder with a page for each document at the document's own path, `index.html` for `index` and
 * `README`, and assets that the pages share. All addresses are relative, so it works from a disk
 * and below any path of a server. The policy of a page allows the files beside it, which browsers
 * apply to `file:` addresses too; hashes of script files are of no use there, since Chromium and
 * Safari's engine check them only over HTTP. `url` is where the folder will be on the web: the
 * page for missing addresses, which a server shows at any depth, then links from there, and the
 * folder gets a `sitemap.xml`.
 */
export function siteFolder(documents: readonly string[], url?: string): SiteWriter {
  const { outputs, problems } = pageOutputs(documents);
  const outputOf = (document: string) => outputs.get(document) ?? "";
  const images = new Map<string, Buffer>();
  let searchIndex: { path: string; data: Buffer } | undefined;
  const base = url && new URL(url).pathname;
  const address = (from: string, to: string) =>
    from === NOT_FOUND && base
      ? base + encodePath(to)
      : encodePath(path.posix.relative(path.posix.dirname(outputOf(from)), to));
  return {
    together: false,
    idPrefix: () => "",
    pageHref: (from, to, anchor) => {
      const hash = anchor === undefined ? "" : `#${encodeURIComponent(anchor)}`;
      return from === to && hash ? hash : address(from, outputOf(to)) + hash;
    },
    imageSrc: (from, { name, data }) => {
      const bytes = Buffer.from(data);
      const file = assetPath(name, bytes);
      images.set(file, bytes);
      return address(from, file);
    },
    search: (pages) => {
      // Pages without any text cannot be found.
      const found = pages.filter(({ sections }) =>
        sections.some(({ heading, text }) => heading || text),
      );
      const indexed = found.map(
        ({ document, title, sections }): IndexedPage => [
          title,
          encodePath(outputOf(document)),
          sections
            .slice(1)
            .map(({ id, heading }) => (id === headingSlug(heading) ? [heading] : [heading, id])),
        ],
      );
      const texts = found.flatMap(({ sections }) => sections.map(({ text }) => text));
      const words = packWords(wordLists(texts, INDEX_LETTERS), texts.length);
      const data = Buffer.from(
        `botdepotSearch(${JSON.stringify(indexed)},${JSON.stringify(words)})`,
        "utf8",
      );
      const file = assetPath("search-index.js", data);
      searchIndex = { path: file, data };
      return (from) => {
        const index = address(from, file);
        return { index, base: index.slice(0, index.length - file.length) };
      };
    },
    problems,
    write: (site) => {
      // One of the pages is the one for missing addresses.
      const hasTransitions = site.pages.length > 2;
      const css = Buffer.from(
        site.fonts.map(({ face }) => face).join("") +
          site.css +
          (hasTransitions ? PAGE_TRANSITIONS : ""),
        "utf8",
      );
      const stylesheet = assetPath("site.css", css);
      const scripts = new Map(
        site.scripts.map(({ name, code }) => {
          const data = Buffer.from(code, "utf8");
          return [name, { path: assetPath(`${name}.js`, data), data }];
        }),
      );
      const webAddress = (document: string) =>
        // Servers show an index for the address of its directory.
        url && url + encodePath(outputOf(document).replace(/(^|\/)index\.html$/, "$1"));
      const pages = site.pages.flatMap((page) => {
        const { document } = page;
        // A document can take the name of the page for missing addresses.
        if (!outputs.has(document)) return [];
        const html = pageHtml(site, page, {
          policy: [
            "style-src 'self' 'unsafe-inline'",
            "font-src 'self'",
            `img-src 'self' data:${webImages(page)}`,
            ...(page.scripts.length ? ["script-src 'self'"] : []),
          ],
          styles: `<link rel="stylesheet" href="${address(document, stylesheet)}">`,
          script: (name) =>
            `<script src="${address(document, scripts.get(name)?.path ?? "")}"></script>`,
          address: document === NOT_FOUND ? undefined : webAddress(document),
          showsWhole: hasTransitions,
        });
        return [{ path: outputOf(document), data: Buffer.from(html, "utf8") }];
      });
      const search = searchIndex ? [searchIndex] : [];
      const sitemap = documents.map(
        (document) => `<url><loc>${escapeHtml(webAddress(document) ?? "")}</loc></url>`,
      );
      const files = [
        ...pages,
        { path: stylesheet, data: css },
        ...site.fonts.map(({ file, data }) => ({ path: `${ASSETS}/${file}`, data })),
        ...scripts.values(),
        ...[...images].map(([file, data]) => ({ path: file, data })),
        ...search,
        ...(url ? [{ path: "sitemap.xml", data: Buffer.from(sitemapXml(sitemap)) }] : []),
      ];
      const sum = (parts: readonly { data: Buffer }[]) =>
        parts.reduce((bytes, { data }) => bytes + data.byteLength, 0);
      const data = site.pages.reduce((bytes, { body }) => bytes + dataSize(body), 0);
      return {
        files,
        sizes: {
          pages: sum(pages) - data,
          data,
          images: sum([...images.values()].map((image) => ({ data: image }))),
          styles: css.byteLength,
          fonts: site.fonts.map(({ family, data }) => ({ family, bytes: data.byteLength })),
          scripts: site.scripts.map(scriptSize),
          search: sum(search),
          total: sum(files),
        },
      };
    },
  };
}

/** A soft change from page to page, in browsers that have it and for readers who want motion. */
const PAGE_TRANSITIONS =
  "@media (prefers-reduced-motion:no-preference){@view-transition{navigation:auto}}";

/** The id of the last element of a page, which no heading can have. */
const END = "/end";

const encodePath = (file: string) => file.split("/").map(encodeURIComponent).join("/");

const sitemapXml = (urls: readonly string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("\n")}
</urlset>
`;

const scriptSize = ({ name, code }: PageScript) => ({ name, bytes: Buffer.byteLength(code) });

function dataSize(body: string): number {
  return [...body.matchAll(/<script type="application\/json">.*?<\/script>/gs)].reduce(
    (sum, [block]) => sum + Buffer.byteLength(block),
    0,
  );
}

function assetPath(name: string, data: Buffer): string {
  const { name: base, ext } = path.posix.parse(name);
  const hash = createHash("sha256").update(data).digest("hex").slice(0, 8);
  return `${ASSETS}/${base}-${hash}${ext.toLowerCase()}`;
}

/** What the policy allows of web images: nothing on a page without any. */
function webImages({ remote }: SitePage): string {
  if (!remote.length) return "";
  // Not by host, since an image may redirect to another one. `http:` allows HTTPS too, and `//host`
  // takes the scheme of the page.
  return remote.every((url) => /^https:/i.test(url)) ? " https:" : " http:";
}

function pageHtml(
  { title: siteTitle, lang, rootAttributes }: ExportedSite,
  { title, heading, description, body, scripts }: SitePage,
  {
    policy,
    styles,
    script,
    address,
    showsWhole = false,
  }: {
    policy: string[];
    styles: string;
    /** The element that runs a script. */
    script: (name: PageScript["name"]) => string;
    /** Where the page will be on the web, for search engines and previews of links to it. */
    address?: string;
    /**
     * Whether the page shows only once it is all there and its scripts have run. Chromium drops
     * the transition to a page that shows earlier, and the menu would jump to its place.
     */
    showsWhole?: boolean;
  },
): string {
  const attributes = Object.entries({ lang, ...rootAttributes })
    .map(([name, value]) => ` ${name}="${escapeHtml(value)}"`)
    .join("");
  const rules = ["default-src 'none'", ...policy, "base-uri 'none'", "form-action 'none'"];
  const preview = Object.entries({
    type: "article",
    site_name: siteTitle,
    title: heading,
    description,
    url: address,
  }).flatMap(([name, value]) =>
    value ? [`<meta property="og:${name}" content="${escapeHtml(value)}">`] : [],
  );
  const head = [
    ...(description ? [`<meta name="description" content="${escapeHtml(description)}">`] : []),
    ...(address ? [`<link rel="canonical" href="${escapeHtml(address)}">`, ...preview] : []),
    // Before the styles, so that nothing shows in the wrong theme.
    ...scripts.filter((name) => name === "theme").map(script),
    styles,
    ...(showsWhole ? [`<link rel="expect" href="#${END}" blocking="render">`] : []),
  ];
  const last = scripts.filter((name) => name !== "theme").map(script);
  return `<!doctype html>
<html${attributes}>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${rules.join("; ")}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>${escapeHtml(title)}</title>
${head.join("\n")}
</head>
<body>${body}${last.join("")}${showsWhole ? `<i id="${END}"></i>` : ""}</body>
</html>
`;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const withoutExtension = (document: string) =>
  document.slice(0, document.length - path.posix.extname(document).length);

/** `name`, or the first of `name-2`, `name-3` that is not in `taken`, where it then is. */
function unused(name: string, taken: Set<string>): string {
  let free = name;
  // Some disks do not tell `A.html` from `a.html`.
  for (let n = 2; taken.has(free.toLowerCase()); n += 1) free = `${name}-${n}`;
  taken.add(free.toLowerCase());
  return free;
}

/** An id for each document from its path. None has `--`, which separates it from a heading's id. */
function pageIds(documents: readonly string[]): Map<string, string> {
  const taken = new Set<string>();
  return new Map(
    documents.map((document) => {
      const dir = path.posix.dirname(document);
      const place = indexRank(document) < 2 && dir !== "." ? dir : withoutExtension(document);
      const id = place
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{Nd}_]+/gu, "-")
        .replace(/^-|-$/g, "");
      return [document, unused(id || "page", taken)];
    }),
  );
}

function pageOutputs(documents: readonly string[]): {
  outputs: Map<string, string>;
  problems: ArtifactDiagnostic[];
} {
  const problems: ArtifactDiagnostic[] = [];
  const report = (message: string) =>
    problems.push({ severity: "warning", code: "PAGE_NAME", message });
  const taken = new Set<string>();
  const outputs = new Map<string, string>();
  // An index goes before a README, which then keeps its own name.
  for (const document of [...documents].sort((a, b) => indexRank(a) - indexRank(b))) {
    const plain = withoutExtension(document);
    const index = path.posix.join(path.posix.dirname(document), "index");
    const wanted = indexRank(document) < 2 && !taken.has(index.toLowerCase()) ? index : plain;
    const name = unused(wanted, taken);
    outputs.set(document, `${name}.html`);
    if (name !== wanted)
      report(`${document} becomes ${name}.html, since another document has ${wanted}.html.`);
  }
  if (!taken.has("404")) outputs.set(NOT_FOUND, "404.html");
  if (!taken.has("index"))
    report("The site has no index.html at its top. Add an index.md or a README.md.");
  return { outputs, problems };
}
