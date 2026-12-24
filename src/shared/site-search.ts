/**
 * Search in exported documents: how a page's text splits into sections, the index of a site
 * folder, and which places match a query. The export and the script of the page share it.
 */

/** The text under a heading, up to the next one. */
export interface PageSection {
  /** The heading's id on the page. Like `heading`, empty for the text before the first one. */
  id: string;
  heading: string;
  /** 1 to 6, or 0 before the first heading. */
  level: number;
  text: string;
}

/** Text, or an element with its tag name in lower case. */
export type PageNode<Node> =
  | string
  | { tag: string; id: string; hidden?: boolean; children: Iterable<Node> };

/** Elements that do not end a word. */
const INLINE = new Set(
  "a abbr b bdi bdo code del em i ins kbd mark q s samp small span strong sub sup time u var".split(
    " ",
  ),
);
/** Drawings, formulas, and controls, whose text does not read as sentences. */
const SKIPPED = new Set("button math nav script style svg template".split(" "));

/** The sections of a rendered document, always with the one before the first heading. */
export function pageSections<Node>(
  root: Node,
  read: (node: Node) => PageNode<Node> | undefined,
): PageSection[] {
  const sections: PageSection[] = [{ id: "", heading: "", level: 0, text: "" }];
  const visit = (node: Node, part: "heading" | "text") => {
    const parts = read(node);
    if (parts === undefined) return;
    if (typeof parts === "string") {
      (sections.at(-1) as PageSection)[part] += parts;
      return;
    }
    if (parts.hidden || SKIPPED.has(parts.tag)) return;
    const level = parts.id ? Number(/^h([1-6])$/.exec(parts.tag)?.[1] ?? 0) : 0;
    if (level) sections.push({ id: parts.id, heading: "", level, text: "" });
    const into = level ? "heading" : part;
    const gap = INLINE.has(parts.tag) ? "" : " ";
    (sections.at(-1) as PageSection)[into] += gap;
    for (const child of parts.children) visit(child, into);
    (sections.at(-1) as PageSection)[into] += gap;
  };
  visit(root, "text");
  const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
  return sections.map((section) => ({
    ...section,
    heading: tidy(section.heading),
    text: tidy(section.text),
  }));
}

/** A page as the script searches it. Its sections are the text before the first heading, then each heading's. */
export interface SearchPage {
  title: string;
  href: string;
  headings: [id: string, heading: string][];
}

/** The numbers of the sections that have a word, or "common" for a word that is in too many to list. */
type Sections = readonly number[] | "common";

export interface SearchIndex {
  pages: SearchPage[];
  /** By word, or by the first `letters` letters of longer words. Sections count on from page to page. */
  words: ReadonlyMap<string, Sections>;
  letters?: number;
  /** The text of the menu, where a browser looks for a word before it does on the page. */
  menu: string;
}

/** A place that matches a query. */
export interface SearchHit {
  /** Its place in the index. */
  page: number;
  title: string;
  /** Absent when the place is the page itself. */
  heading?: string;
  /** Has a text fragment for a word in the text when a browser finds it there, to scroll to and mark. */
  href: string;
  /** Higher is better: titles, then headings, then text. */
  rank: number;
}

/** A word as it is written, and without case and accents. */
interface Word {
  written: string;
  word: string;
}

/** Scripts that put no spaces between words: each character counts as a word. */
const UNSPACED = "[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}]";
const WORD = new RegExp(`${UNSPACED}\\p{M}*|(?:(?!${UNSPACED})[\\p{L}\\p{N}\\p{M}])+`, "gu");

function wordsOf(text: string): Word[] {
  return [...text.matchAll(WORD)].flatMap(([written]) => {
    // Compatibility forms can bring signs with them, such as the brackets of U+2474.
    const word = written
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, "");
    return word ? [{ written, word }] : [];
  });
}

const firstLetters = (word: string, count: number) => [...word].slice(0, count).join("");

/** The sections that have each word, or each start of `letters` letters, by their place in `texts`. */
export function wordLists(texts: readonly string[], letters = Infinity): Map<string, number[]> {
  const lists = new Map<string, number[]>();
  for (const [section, text] of texts.entries())
    for (const { word } of wordsOf(text)) {
      const key = firstLetters(word, letters);
      const list = lists.get(key) ?? [];
      if (list.at(-1) !== section) list.push(section);
      lists.set(key, list);
    }
  return lists;
}

/**
 * The places that match all words of `query`, each word from its start, best first. A place under
 * a heading may take words from the heading and the page's title. Common words match everywhere,
 * so they find nothing alone; `common` says that the query has one. Among equals, the page
 * with the best place comes first, then the one with the most, and its places stay together.
 */
export function search(index: SearchIndex, query: string): { hits: SearchHit[]; common: boolean } {
  const words = [...new Map(wordsOf(query).map((one) => [one.word, one])).values()];
  const inText = words.map((word) => textMatches(index, word));
  const menu = wordsOf(index.menu);
  const hits: SearchHit[] = [];
  let first = 0;
  for (const [page, { title, href, headings }] of (words.length ? index.pages : []).entries()) {
    const inTitle = nameMatches(title, words);
    // The list of contents, which comes before the text, has the headings too.
    const names = wordsOf(headings.map(([, heading]) => heading).join(" "));
    const taken = new Set([...menu, ...names].map(({ word }) => word));
    const titleHit = inTitle.some(Boolean) && inTitle.every((one, i) => one || inText[i]?.common);
    const rank = (level: number, exact: boolean[]) => level + (exact.every(Boolean) ? 0.5 : 0);
    if (titleHit)
      hits.push({
        page,
        title,
        href,
        rank: rank(
          3,
          inTitle.map((one) => one !== "start"),
        ),
      });

    for (const [i, [id, heading]] of [["", ""] as const, ...headings].entries()) {
      const inHeading = nameMatches(heading, words);
      const keys = inText.map(({ sections }) => sections.get(first + i));
      const named = words.map((_, w) => inHeading[w] ?? inTitle[w]);
      if (!words.every((_, w) => named[w] || keys[w] || inText[w]?.common)) continue;
      const isNamed = inHeading.some(Boolean);
      const isListed = keys.some((key, w) => key && !named[w]);
      if (!isNamed && !isListed) continue;
      if (titleHit && heading === title) continue;
      const exact = words.map(
        ({ word }, w) => named[w] === "whole" || keys[w] === word || !(named[w] || keys[w]),
      );
      // A browser goes to the first place that has the word, wherever the address leads.
      const marks = words.flatMap((word, w) => {
        const key = keys[w];
        if (!key || named[w] || isIn(index.words.get(key), first, first + i)) return [];
        const text = markText(index, word, key);
        return text && !wordsOf(text).some((one) => taken.has(one.word)) ? [text] : [];
      });
      hits.push({
        page,
        title,
        ...(heading && heading !== title && { heading }),
        href: placeHref(href, id, marks[0]),
        rank: rank(isNamed ? 2 : 1, exact),
      });
    }
    first += headings.length + 1;
  }
  const pages = new Map<number, { best: number; count: number }>();
  for (const { page, rank } of hits) {
    const { best, count } = pages.get(page) ?? { best: 0, count: 0 };
    pages.set(page, { best: Math.max(best, rank), count: count + 1 });
  }
  const compare = (a: SearchHit, b: SearchHit) => {
    const [one, two] = [pages.get(a.page), pages.get(b.page)];
    if (a.rank !== b.rank || !one || !two) return b.rank - a.rank;
    return two.best - one.best || two.count - one.count || a.page - b.page;
  };
  return {
    hits: hits.sort(compare),
    common: inText.some(({ common }) => common),
  };
}

/**
 * The best `most` of `hits`, in their order. A page gets more than three only when the other pages
 * leave room.
 */
export function bestHits(hits: readonly SearchHit[], most: number): SearchHit[] {
  const counts = new Map<number, number>();
  const spread = hits.filter(({ page }) => {
    const count = (counts.get(page) ?? 0) + 1;
    counts.set(page, count);
    return count <= 3;
  });
  const best = new Set([...new Set([...spread, ...hits])].slice(0, most));
  return hits.filter((hit) => best.has(hit));
}

/** For each of `words`, whether `name` has it whole or as the start of another. */
function nameMatches(name: string, words: readonly Word[]): ("whole" | "start" | undefined)[] {
  const own = wordsOf(name);
  return words.map(({ word }) =>
    own.some((one) => one.word === word)
      ? "whole"
      : own.some((one) => one.word.startsWith(word))
        ? "start"
        : undefined,
  );
}

/** The sections whose text has `word`, each with what the index lists it under, best the word itself. */
function textMatches({ words, letters = Infinity }: SearchIndex, { word }: Word) {
  const sections = new Map<number, string>();
  let common = false;
  const start = firstLetters(word, letters);
  // Only a word that is shorter than the starts in the index can begin several of them.
  const keys = [...word].length < letters ? words.keys() : [start];
  for (const key of keys) {
    if (!key.startsWith(start)) continue;
    const list = words.get(key) ?? [];
    if (list === "common") common = true;
    else for (const section of list) if (sections.get(section) !== word) sections.set(section, key);
  }
  return { sections, common };
}

/**
 * What a browser can find of `word` in the text listed under `key`. It marks whole words only, so
 * nothing for the start of one that the index has cut.
 */
function markText({ letters = Infinity }: SearchIndex, word: Word, key: string) {
  if ([...key].length < letters) return key;
  return [...word.word].length >= letters ? word.written : undefined;
}

/** Whether one of `sections` is from `start` up to `end`, without `end`. */
const isIn = (sections: Sections = [], start: number, end: number) =>
  sections === "common" || sections.some((section) => section >= start && section < end);

function placeHref(page: string, id: string, mark: string | undefined): string {
  const place = id ? `${page.replace(/#.*/, "")}#${encodeURIComponent(id)}` : page;
  if (!mark) return place;
  return `${place}${place.includes("#") ? "" : "#"}${TEXT_FRAGMENT}text=${encodeURIComponent(mark)}`;
}

/** Starts the part of an address that is for the browser alone. Scripts do not see it. */
export const TEXT_FRAGMENT = ":~:";

/** The first letters of a word that the index of a folder keeps. */
export const INDEX_LETTERS = 5;

/** A page in the index of a folder. A heading has its id only when its text has another slug. */
export type IndexedPage = [title: string, href: string, headings: [heading: string, id?: string][]];

/**
 * The digits of numbers: characters that no word has and that a JSON string holds as they are. The
 * first half are for the last digit of a number, the second half for those before.
 */
const DIGITS = " !#$%&'()*+,-./:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]^_`{|}";
const BASE = DIGITS.length / 2;
/** Stands for the list of a common word. */
const COMMON = "~";

/** Lists of `wordLists` as text, for `sections` sections in all. Words on more than half of them lose their list. */
export function packWords(lists: ReadonlyMap<string, readonly number[]>, sections: number): string {
  let last = "";
  return [...lists]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([word, list]) => {
      let shared = 0;
      while (shared < last.length && shared < 9 && last[shared] === word[shared]) shared += 1;
      last = word;
      const isCommon = list.length > Math.max(sections / 2, FEWEST_COMMON);
      const steps = list.map((section, i) => packNumber(section - (list[i - 1] ?? -1) - 1));
      return shared + word.slice(shared) + (isCommon ? COMMON : steps.join(""));
    })
    .join("");
}

/** A word in no more sections than this keeps its list on the smallest site. */
const FEWEST_COMMON = 10;

function packNumber(value: number): string {
  let text = DIGITS.charAt(value % BASE);
  for (let rest = Math.floor(value / BASE); rest > 0; rest = Math.floor(rest / BASE))
    text = DIGITS.charAt(BASE + (rest % BASE)) + text;
  return text;
}

export function unpackWords(packed: string): Map<string, Sections> {
  const words = new Map<string, Sections>();
  const digits = new Map([...DIGITS].map((digit, i) => [digit, i]));
  let word = "";
  let start = 0;
  while (start < packed.length) {
    const shared = Number(packed[start]);
    let at = start + 1;
    while (!digits.has(packed[at] ?? "") && packed[at] !== COMMON && at < packed.length) at += 1;
    word = word.slice(0, shared) + packed.slice(start + 1, at);
    const list: number[] = [];
    let value = 0;
    for (let digit = digits.get(packed[at] ?? ""); digit !== undefined; ) {
      value = value * BASE + (digit % BASE);
      if (digit < BASE) {
        list.push((list.at(-1) ?? -1) + value + 1);
        value = 0;
      }
      at += 1;
      digit = digits.get(packed[at] ?? "");
    }
    words.set(word, packed[at] === COMMON ? "common" : list);
    start = packed[at] === COMMON ? at + 1 : at;
  }
  return words;
}
