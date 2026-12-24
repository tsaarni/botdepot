/**
 * Script of an exported file that holds several documents: shows the one that the address names,
 * `#page-id` or `#page-id--heading`, and the first one for any other address.
 */
import { TEXT_FRAGMENT } from "../../../shared/site-search.ts";
import { showCurrentLink } from "./scroll-within.ts";

const articles = [...document.querySelectorAll<HTMLElement>("[data-behavior~=pages] > article")];
const links = document.querySelectorAll<HTMLAnchorElement>("[data-menu] a");

function idIn(hash: string): string {
  const id = hash.slice(1).split(TEXT_FRAGMENT)[0] ?? "";
  try {
    return decodeURIComponent(id);
  } catch {
    // A stray `%`: no id matches it.
    return id;
  }
}

/** Shows the document that has `id`, or the first one, and returns its own id. */
function showDocument(id: string): string | undefined {
  const page = id.split("--")[0];
  const shown = articles.find((article) => article.id === page) ?? articles[0];
  if (!shown) return undefined;
  for (const article of articles) article.hidden = article !== shown;
  for (const link of links) {
    if (idIn(link.hash) === shown.id) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  showCurrentLink();
  document.title = shown.dataset.windowTitle ?? document.title;
  return shown.id;
}

/** The id of a search result that the browser itself scrolls to. */
let followed: string | undefined;

function show() {
  const id = idIn(location.hash);
  const shown = showDocument(id);
  if (id === followed) {
    followed = undefined;
    return;
  }
  // The browser looked for the target while its document was hidden.
  const target = id === shown ? undefined : document.getElementById(id);
  if (target) target.scrollIntoView();
  else window.scrollTo(0, 0);
}

// The browser finds the word of a search result only in a document that shows already.
document.addEventListener("click", (event) => {
  const link = event.target instanceof Element ? event.target.closest("a") : null;
  if (!link?.hash.includes(TEXT_FRAGMENT)) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const id = idIn(link.hash);
  // The address of the place that shows already does not change, so `show` does not run.
  followed = id === idIn(location.hash) ? undefined : id;
  showDocument(id);
});
addEventListener("hashchange", show);
// On a narrow page the open menu pushes down what its link leads to, also when that shows already.
for (const link of links)
  link.addEventListener("click", () => link.closest("details")?.removeAttribute("open"));
show();
