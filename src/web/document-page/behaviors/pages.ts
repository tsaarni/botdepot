/**
 * Script of an exported file that holds several documents: shows the one that the address names,
 * `#page-id` or `#page-id--heading`, and the first one for any other address.
 */
const articles = [...document.querySelectorAll<HTMLElement>("[data-behavior~=pages] > article")];
const links = document.querySelectorAll<HTMLAnchorElement>("[data-menu] a");

function show() {
  let hash = location.hash.slice(1);
  try {
    hash = decodeURIComponent(hash);
  } catch {
    // A stray `%`: no id matches it.
  }
  const id = hash.split("--")[0];
  const shown = articles.find((article) => article.id === id) ?? articles[0];
  if (!shown) return;
  for (const article of articles) article.hidden = article !== shown;
  for (const link of links) {
    if (decodeURIComponent(link.hash.slice(1)) === shown.id)
      link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  document.title = shown.dataset.windowTitle ?? document.title;
  // The browser looked for the target while its document was hidden.
  const target = hash === shown.id ? undefined : document.getElementById(hash);
  if (target) target.scrollIntoView();
  else window.scrollTo(0, 0);
}

addEventListener("hashchange", show);
// On a narrow page the open menu pushes down what its link leads to, also when that shows already.
for (const link of links)
  link.addEventListener("click", () => link.closest("details")?.removeAttribute("open"));
show();
