/** Script of an exported page: marks the heading in view in the contents beside the text. */
import { scrollWithin } from "./scroll-within.ts";

for (const contents of document.querySelectorAll<HTMLElement>("[data-behavior~=contents]")) {
  const entries = [...contents.querySelectorAll<HTMLAnchorElement>("a")].flatMap((link) => {
    const heading = document.getElementById(decodeURIComponent(link.hash.slice(1)));
    return heading ? [{ link, heading }] : [];
  });
  let marked: HTMLAnchorElement | undefined;
  const mark = () => {
    // Not in view: a narrow page, or another document of the file shows.
    if (!contents.offsetParent) return;
    const { scrollHeight } = document.documentElement;
    const atEnd = window.scrollY > 0 && window.scrollY + window.innerHeight >= scrollHeight - 2;
    // The last one that passed the upper part of the window. The end of a page cannot reach it.
    const current = atEnd
      ? entries.at(-1)
      : entries.findLast(({ heading }) => heading.getBoundingClientRect().top < innerHeight / 4);
    if (current?.link === marked) return;
    marked?.removeAttribute("aria-current");
    marked = current?.link;
    marked?.setAttribute("aria-current", "location");
    if (marked) scrollWithin(contents, marked);
  };
  let waiting = false;
  const later = () => {
    if (waiting) return;
    waiting = true;
    requestAnimationFrame(() => {
      waiting = false;
      mark();
    });
  };
  addEventListener("scroll", later, { passive: true });
  addEventListener("resize", later);
  addEventListener("hashchange", later);
  mark();
}
