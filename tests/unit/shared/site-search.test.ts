import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pageText, shortDescription } from "../../../src/server/documents/page-text.ts";
import {
  bestHits,
  packWords,
  type SearchPage,
  search,
  unpackWords,
  wordLists,
} from "../../../src/shared/site-search.ts";

interface TestPage extends SearchPage {
  texts: string[];
}
const page = (
  title: string,
  sections: [heading: string, text: string][],
  intro = "",
): TestPage => ({
  title,
  href: `${title.toLowerCase()}.html`,
  headings: sections.map(([heading]) => [heading.toLowerCase(), heading]),
  texts: [intro, ...sections.map(([, text]) => text)],
});
const hitsOf = (query: string, pages: TestPage[], letters?: number, menu = "") => {
  const texts = pages.flatMap((one) => one.texts);
  const words = unpackWords(packWords(wordLists(texts, letters), texts.length));
  return search({ pages, words, letters, menu }, query);
};
const find = (query: string, ...pages: TestPage[]) =>
  hitsOf(query, pages).hits.map(({ href }) => href);

describe("site search", () => {
  it("splits a page into its sections, without drawings and line numbers", () => {
    const { sections, paragraph } = pageText(
      '<template shadowrootmode="open"><svg><text>Box</text></svg></template><p></p><p>One<br>t<b>w</b>o</p>' +
        '<h2 id="a-b">A <code>b</code></h2><div><span data-line-gutter="">7</span><span>let x</span></div>',
    );
    assert.deepEqual(sections, [
      { id: "", heading: "", level: 0, text: "One two" },
      { id: "a-b", heading: "A b", level: 2, text: "let x" },
    ]);
    assert.equal(paragraph, "One two");
    assert.equal(shortDescription("x".repeat(200)).length, 161);
  });

  it("ranks titles over headings, and headings over text", () => {
    const text = page("Alpha", [["Setup", "Then retry it."]]);
    const heading = page("Beta", [["Retry", "Again."]]);
    const title = page("Retry", [["More", "Other."]]);
    assert.deepEqual(find("retry", text, heading, title), [
      "retry.html",
      "beta.html#retry",
      "alpha.html#setup:~:text=retry",
    ]);
    // Whole words first, each word from its start, and accents and case do not count.
    assert.deepEqual(find("set", text, page("Gamma", [["Set", ""]])), [
      "gamma.html#set",
      "alpha.html#setup",
    ]);
    assert.deepEqual(find("etup", text), []);
    assert.deepEqual(find("RÉTRY then", text), ["alpha.html#setup:~:text=retry"]);
    assert.deepEqual(find("beta again", text, heading), ["beta.html#retry:~:text=again"]);
    assert.deepEqual(find("字", page("Han", [], "漢字です")), ["han.html#:~:text=%E5%AD%97"]);
    assert.deepEqual(find(" - ", text), []);
  });

  it("marks only what the browser can find as a whole word", () => {
    const text = page("Alpha", [["Setup", "No permissions yet."]]);
    const link = (query: string, letters?: number) => hitsOf(query, [text], letters).hits[0]?.href;
    assert.equal(link("perm"), "alpha.html#setup:~:text=permissions");
    // The index has only "permi" here.
    assert.equal(link("perm", 5), "alpha.html#setup");
    assert.equal(link("Permissions", 5), "alpha.html#setup:~:text=Permissions");
    assert.equal(link("ye", 5), "alpha.html#setup:~:text=yet");
  });

  it("marks a word only where the browser finds it first", () => {
    const text = page("Alpha", [
      ["One", "Retry it, or give up."],
      ["Two", "Retry later."],
      ["Later", ""],
    ]);
    const links = (query: string, menu?: string) =>
      hitsOf(query, [text], undefined, menu).hits.map(({ href }) => href);
    assert.deepEqual(links("retry"), ["alpha.html#one:~:text=retry", "alpha.html#two"]);
    assert.deepEqual(links("give retry"), ["alpha.html#one:~:text=give"]);
    assert.deepEqual(links("retry give", "Retry"), ["alpha.html#one:~:text=give"]);
    assert.deepEqual(links("later"), ["alpha.html#later", "alpha.html#two"]);
    assert.deepEqual(links("give", "Pages Give"), ["alpha.html#one"]);
  });

  it("keeps the sections of each word through the packed index", () => {
    const texts: string[] = Array.from({ length: 2000 }, (_, i) => (i % 7 ? "all" : "all seven"));
    texts[1999] = "all rare9 Ünïque 漢字 session_id ⑴ 𝒳";
    const lists = wordLists(texts);
    const words = unpackWords(packWords(lists, texts.length));
    assert.equal(words.get("all"), "common");
    lists.delete("all");
    for (const [word, sections] of lists) assert.deepEqual(words.get(word), sections, word);
    assert.equal(words.size, lists.size + 1);
  });

  it("puts the page with the best match, then the most, first among equals", () => {
    const many = page("Many", [
      ["A", "Retry."],
      ["B", "Other."],
      ["C", "Retry."],
    ]);
    const pages = [page("One", [["A", "Retry."]]), many, page("Two", [["A", "Retry."]])];
    const about = page("About", [
      ["Retry", ""],
      ["B", "Retry."],
    ]);
    const places = hitsOf("retry", pages).hits.map(({ href }) => href.replace(/:~:.*/, ""));
    assert.deepEqual(places, ["many.html#a", "many.html#c", "one.html#a", "two.html#a"]);
    const titles = hitsOf("retry", [...pages, about]).hits.map(({ title }) => title);
    assert.deepEqual(titles, ["About", "About", "Many", "Many", "One", "Two"]);
  });

  it("leaves room for other pages", () => {
    const sections = (count: number) =>
      Array.from({ length: count }, (_, i): [string, string] => [`H${i}`, "Retry."]);
    const { hits } = hitsOf("retry", [page("Long", sections(8)), page("Short", sections(2))]);
    const pages = (most: number) => bestHits(hits, most).map((hit) => hit.page);
    assert.deepEqual(pages(5), [0, 0, 0, 1, 1]);
    assert.deepEqual(pages(6), [0, 0, 0, 0, 1, 1]);
    assert.equal(pages(20).length, 10);
  });

  it("finds nothing by a common word alone", () => {
    const pages = Array.from({ length: 20 }, (_, i) => page(`P${i}`, [], `the word${i}`));
    assert.deepEqual(hitsOf("the", pages, 5), { hits: [], common: true });
    assert.deepEqual(
      hitsOf("the p3", pages, 5).hits.map(({ href }) => href),
      ["p3.html"],
    );
  });
});
