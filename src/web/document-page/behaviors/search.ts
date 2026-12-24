/**
 * Script of the pages of a site: the search field in the menu. A folder has an index, which loads
 * at the first focus. In one file the script reads the text from the page.
 */
import { headingSlug } from "../../../document/anchors.ts";
import {
  bestHits,
  INDEX_LETTERS,
  type IndexedPage,
  pageSections,
  type SearchHit,
  type SearchIndex,
  type SearchPage,
  search,
  unpackWords,
  wordLists,
} from "../../../shared/site-search.ts";
import { isEditableTarget, wrapStep } from "../../base/keys.ts";

declare global {
  interface Window {
    /** The index calls it: the pages, and what `packWords` made of their texts. */
    botdepotSearch?: (pages: IndexedPage[], words: string) => void;
  }
}

const MOST_HITS = 20;

/** Loads the script `src`. `base` leads from this page to the top of the folder. */
function folderIndex(src: string, base: string): Promise<SearchIndex> {
  return new Promise((resolve, reject) => {
    window.botdepotSearch = (pages, words) =>
      resolve({
        pages: pages.map(([title, href, headings]) => ({
          title,
          href: base + href,
          headings: headings.map(([heading, id = headingSlug(heading)]) => [id, heading]),
        })),
        words: unpackWords(words),
        letters: INDEX_LETTERS,
        menu: menuText(),
      });
    const script = document.createElement("script");
    script.src = src;
    script.onerror = () => reject(new Error(src));
    document.head.append(script);
  });
}

/** The documents of this file, with the titles and links of the menu. */
function fileIndex(): SearchIndex {
  const pages: SearchPage[] = [];
  const texts: string[] = [];
  for (const link of document.querySelectorAll<HTMLAnchorElement>("[data-menu] a")) {
    const article = document.getElementById(decodeURIComponent(link.hash.slice(1)));
    const body = article?.querySelector("[data-document]");
    if (!body) continue;
    const sections = pageSections<Node>(body, (node) => {
      if (node instanceof Text) return node.data;
      if (!(node instanceof Element)) return undefined;
      const hidden = node.hasAttribute("data-line-gutter");
      return { tag: node.localName, id: node.id, hidden, children: node.childNodes };
    });
    if (!sections.some(({ heading, text }) => heading || text)) continue;
    texts.push(...sections.map(({ text }) => text));
    pages.push({
      title: link.textContent,
      href: link.hash,
      headings: sections.slice(1).map(({ id, heading }) => [id, heading]),
    });
  }
  return { pages, words: wordLists(texts), menu: menuText() };
}

const field = document.querySelector<HTMLElement>("[data-behavior~=search]");
/** What the menu shows. The notes of the search are hidden once a result is chosen. */
function menuText(): string {
  const menu = field?.closest("aside");
  if (!menu) return "";
  const texts = document.createTreeWalker(menu, NodeFilter.SHOW_TEXT);
  let all = "";
  while (texts.nextNode())
    if (!texts.currentNode.parentElement?.closest("[role=status]"))
      all += ` ${texts.currentNode.nodeValue}`;
  return all;
}

if (field) mount(field);

function mount(field: HTMLElement) {
  const { index: src, base = "" } = field.dataset;
  const input = field.querySelector("input") as HTMLInputElement;
  const list = field.querySelector("[role=listbox]") as HTMLElement;
  const entry = field.querySelector<HTMLTemplateElement>("[data-hit]")?.content.firstElementChild;
  const notes = [...field.querySelectorAll<HTMLElement>("[data-note]")];
  const pages = field.closest("aside")?.querySelector("details");

  let index: Promise<SearchIndex> | undefined;
  const open = () => {
    index ??= src ? folderIndex(src, base) : Promise.resolve(fileIndex());
    // The next key tries again, and says when that fails too.
    index.catch(() => {
      index = undefined;
    });
    return index;
  };

  const options = () => [...list.children] as HTMLAnchorElement[];
  let active = -1;
  const activate = (next: number) => {
    const all = options();
    all[active]?.setAttribute("aria-selected", "false");
    active = next;
    const option = all[active];
    option?.setAttribute("aria-selected", "true");
    option?.scrollIntoView({ block: "nearest" });
    if (option) input.setAttribute("aria-activedescendant", option.id);
    else input.removeAttribute("aria-activedescendant");
  };

  const say = (name?: "none" | "common" | "failed") => {
    for (const note of notes) note.hidden = note.dataset.note !== name;
  };

  const show = (hits: SearchHit[]) => {
    list.replaceChildren(
      ...hits.map((hit, i) => {
        const option = entry?.cloneNode(true) as HTMLAnchorElement;
        // A browser that does not know text fragments would take them for the id.
        option.href = "fragmentDirective" in document ? hit.href : hit.href.replace(/#?:~:.*/, "");
        option.id = `search-result-${i}`;
        const [title, heading] = option.children;
        title?.append(hit.title);
        if (hit.heading) heading?.append(hit.heading);
        else heading?.remove();
        return option;
      }),
    );
    active = -1;
    activate(-1);
    input.setAttribute("aria-expanded", String(hits.length > 0));
  };

  /** Counts the queries, so that one that is no longer in the field stops. */
  let turn = 0;
  const find = async () => {
    turn += 1;
    const mine = turn;
    const query = input.value.trim();
    if (pages) pages.hidden = query !== "";
    say();
    if (!query) {
      show([]);
      return;
    }
    try {
      const { hits, common } = search(await open(), query);
      if (mine !== turn) return;
      show(bestHits(hits, MOST_HITS));
      if (!hits.length) say(common ? "common" : "none");
    } catch {
      if (mine === turn) say("failed");
    }
  };

  const close = () => {
    input.value = "";
    input.blur();
    void find();
  };

  input.addEventListener("focus", () => {
    // `find` reports a failure once there is a query.
    open().catch(() => {});
  });
  input.addEventListener("input", () => void find());
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp")
      activate(wrapStep(active, options().length, event.key === "ArrowDown" ? 1 : -1));
    else if (event.key === "Enter") options()[Math.max(active, 0)]?.click();
    else if (event.key === "Escape") close();
    else return;
    event.preventDefault();
  });
  // A result on this page loads nothing, so the menu comes back here.
  list.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    // Not between two results.
    if (event.target === list) return;
    // Else the browser finds the word in the field.
    input.value = "";
    setTimeout(close);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
    if (isEditableTarget(event.target)) return;
    event.preventDefault();
    input.focus();
    input.select();
  });
}
