/** Scrolls a list beside the text, such as the menu, without moving the page. */

/** Centers `element` in `container` when it is out of view there. */
export function scrollWithin(container: HTMLElement, element: HTMLElement) {
  const [at, view] = [element.getBoundingClientRect(), container.getBoundingClientRect()];
  if (at.top < view.top || at.bottom > view.bottom)
    container.scrollTop += (at.top + at.bottom - view.top - view.bottom) / 2;
}

export function showCurrentLink() {
  const link = document.querySelector<HTMLElement>("[data-menu] [aria-current]");
  const menu = link?.closest("aside");
  if (link && menu) scrollWithin(menu, link);
}
