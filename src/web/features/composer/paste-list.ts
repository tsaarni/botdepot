/**
 * Convert pasted HTML containing `<ul>` or `<ol>` lists (e.g. from MS Teams, Google Docs, Word,
 * or web pages) into plain Markdown lists for the `<textarea>` composer. Leaves HTML without
 * lists alone so normal plain-text and code pastes keep the browser's default behavior.
 */

/** Minimal DOM-compatible node shape so the tree walker is pure and unit-testable in Node. */
export interface HtmlNodeLike {
  nodeType: number;
  tagName?: string;
  textContent?: string | null;
  childNodes: ArrayLike<HtmlNodeLike>;
  getAttribute?: (name: string) => string | null;
}

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

const IGNORED_TAGS = new Set(["STYLE", "SCRIPT", "HEAD", "META", "LINK", "TITLE", "NOSCRIPT"]);
const BLOCK_TAGS = new Set([
  "P",
  "DIV",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "BLOCKQUOTE",
  "SECTION",
  "ARTICLE",
  "HEADER",
  "FOOTER",
  "PRE",
  "TR",
]);

function tagOf(node: HtmlNodeLike): string {
  return node.tagName ? node.tagName.toUpperCase() : "";
}

function normalizeInlineSpace(text: string): string {
  return text.replace(/\u00a0/g, " ").replace(/[ \t\r\n]+/g, " ");
}

function containsListItem(node: HtmlNodeLike): boolean {
  if (node.nodeType !== ELEMENT_NODE) return false;
  const tag = tagOf(node);
  if (IGNORED_TAGS.has(tag)) return false;
  if (tag === "UL" || tag === "OL") {
    for (let i = 0; i < node.childNodes.length; i += 1) {
      const child = node.childNodes[i];
      if (child.nodeType === ELEMENT_NODE && tagOf(child) === "LI") return true;
      if (containsListItem(child)) return true;
    }
    return false;
  }
  for (let i = 0; i < node.childNodes.length; i += 1) {
    if (containsListItem(node.childNodes[i])) return true;
  }
  return false;
}

/** Collect inline text inside a node, converting `<br>` to `\n` and skipping nested lists. */
function collectItemParts(
  node: HtmlNodeLike,
  lines: string[],
  current: { buf: string },
  nestedLists: HtmlNodeLike[],
): void {
  for (let i = 0; i < node.childNodes.length; i += 1) {
    const child = node.childNodes[i];
    if (child.nodeType === TEXT_NODE) {
      current.buf += normalizeInlineSpace(child.textContent ?? "");
      continue;
    }
    if (child.nodeType !== ELEMENT_NODE) continue;
    const tag = tagOf(child);
    if (IGNORED_TAGS.has(tag)) continue;
    if (tag === "UL" || tag === "OL") {
      nestedLists.push(child);
      continue;
    }
    if (tag === "BR") {
      lines.push(current.buf.trim());
      current.buf = "";
      continue;
    }
    if (BLOCK_TAGS.has(tag)) {
      if (current.buf.trim()) {
        lines.push(current.buf.trim());
        current.buf = "";
      }
      collectItemParts(child, lines, current, nestedLists);
      if (current.buf.trim()) {
        lines.push(current.buf.trim());
        current.buf = "";
      }
      continue;
    }
    collectItemParts(child, lines, current, nestedLists);
  }
}

function collectBlockText(node: HtmlNodeLike): string {
  const lines: string[] = [];
  const current = { buf: "" };
  collectItemParts(node, lines, current, []);
  if (current.buf.trim()) lines.push(current.buf.trim());
  return lines.join("\n").trim();
}

function renderList(listEl: HtmlNodeLike, depth: number, out: string[]): void {
  const ordered = tagOf(listEl) === "OL";
  const parsedStart = ordered ? Number.parseInt(listEl.getAttribute?.("start") ?? "1", 10) : 1;
  const start = Number.isNaN(parsedStart) ? 1 : parsedStart;
  const indent = "  ".repeat(depth);
  let index = 0;

  for (let i = 0; i < listEl.childNodes.length; i += 1) {
    const child = listEl.childNodes[i];
    if (child.nodeType !== ELEMENT_NODE) continue;
    const tag = tagOf(child);
    if (tag === "UL" || tag === "OL") {
      // Google Docs sometimes places nested lists as direct siblings of `<li>`.
      renderList(child, depth + 1, out);
      continue;
    }
    if (tag !== "LI") continue;

    const lines: string[] = [];
    const current = { buf: "" };
    const nestedLists: HtmlNodeLike[] = [];
    collectItemParts(child, lines, current, nestedLists);
    if (current.buf.trim()) lines.push(current.buf.trim());

    const marker = ordered ? `${start + index}. ` : "- ";
    const firstLine = lines[0] ?? "";
    if (firstLine || nestedLists.length === 0) {
      out.push(`${indent}${marker}${firstLine}`);
      for (let j = 1; j < lines.length; j += 1) {
        out.push(lines[j] ? `${indent}  ${lines[j]}` : "");
      }
    }
    for (const nested of nestedLists) {
      renderList(nested, depth + 1, out);
    }
    index += 1;
  }
}

function renderBlocks(container: HtmlNodeLike, blocks: string[]): void {
  let inlineBuf = "";

  function flushInline() {
    const trimmed = inlineBuf.trim();
    if (trimmed) blocks.push(trimmed);
    inlineBuf = "";
  }

  for (let i = 0; i < container.childNodes.length; i += 1) {
    const child = container.childNodes[i];
    if (child.nodeType === TEXT_NODE) {
      inlineBuf += normalizeInlineSpace(child.textContent ?? "");
      continue;
    }
    if (child.nodeType !== ELEMENT_NODE) continue;
    const tag = tagOf(child);
    if (IGNORED_TAGS.has(tag)) continue;

    if (tag === "UL" || tag === "OL") {
      flushInline();
      const lines: string[] = [];
      renderList(child, 0, lines);
      if (lines.length > 0) blocks.push(lines.join("\n"));
      continue;
    }

    if (tag === "BR") {
      inlineBuf += "\n";
      continue;
    }

    if (BLOCK_TAGS.has(tag)) {
      flushInline();
      if (containsListItem(child)) {
        renderBlocks(child, blocks);
      } else {
        const text = collectBlockText(child);
        if (text) blocks.push(text);
      }
      continue;
    }

    // Inline wrappers (`<span>`, `<b>`, etc.) may wrap lists in editors like Google Docs.
    if (containsListItem(child)) {
      flushInline();
      renderBlocks(child, blocks);
    } else {
      inlineBuf += collectBlockText(child);
    }
  }
  flushInline();
}

/**
 * Convert a parsed HTML root into Markdown when it contains at least one list (`<ul>`/`<ol>`),
 * or return `undefined` if there are no lists.
 */
export function nodeListToMarkdown(root: HtmlNodeLike): string | undefined {
  if (!containsListItem(root)) return undefined;
  const blocks: string[] = [];
  renderBlocks(root, blocks);
  const result = blocks.join("\n\n").trim();
  return result || undefined;
}

/**
 * Parse clipboard `text/html` in the browser and convert it to Markdown when it contains HTML lists;
 * returns `undefined` when no list is present so plain-text paste runs as usual.
 */
export function htmlListToMarkdown(html: string): string | undefined {
  if (!html || !/<[uo]l[\s>]/i.test(html)) return undefined;
  const doc = new DOMParser().parseFromString(html, "text/html");
  return nodeListToMarkdown(doc.body);
}
