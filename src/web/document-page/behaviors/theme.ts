/**
 * Script of the pages of a site, which runs before they show: applies the theme that the reader
 * chose on another page or visit, and then works the switch in the menu.
 */
import { stepIndex } from "../../base/keys.ts";

const KEY = "botdepot-document-theme";
/** In the order of the switch. */
const THEMES = ["system", "light", "dark"] as const;
type Theme = (typeof THEMES)[number];

const root = document.documentElement;
const classesOf = (value: string | undefined) => value?.split(" ").filter(Boolean) ?? [];
/** The dark theme is what the page has without either. */
const classes: Partial<Record<Theme, string[]>> = {
  system: classesOf(root.dataset.systemTheme),
  light: classesOf(root.dataset.lightTheme),
};

let current: Theme = "system";

function apply(theme: Theme) {
  current = theme;
  root.classList.remove(...(classes.system ?? []), ...(classes.light ?? []));
  root.classList.add(...(classes[theme] ?? []));
  root.dataset.appearance = theme;
}

function applyStored() {
  try {
    const stored = localStorage.getItem(KEY);
    apply(THEMES.find((theme) => theme === stored) ?? "system");
  } catch {
    // The browser keeps nothing for this page, so a choice lasts until the reader leaves it.
  }
}

applyStored();
// Shows the controls in the menu, which need scripts.
root.toggleAttribute("data-scripted", true);

document.addEventListener("DOMContentLoaded", () => {
  const group = document.querySelector<HTMLElement>("[data-behavior~=theme]");
  if (!group) return;
  const buttons = [...group.querySelectorAll("button")];
  const show = () => {
    for (const [i, button] of buttons.entries()) {
      const selected = THEMES[i] === current;
      button.setAttribute("aria-checked", String(selected));
      button.tabIndex = selected ? 0 : -1;
    }
  };
  const pick = (index: number) => {
    apply(THEMES[index] ?? "system");
    show();
    try {
      localStorage.setItem(KEY, current);
    } catch {
      // As above.
    }
  };
  for (const [i, button] of buttons.entries()) button.onclick = () => pick(i);
  group.onkeydown = (event) => {
    const next = stepIndex(event.key, THEMES.indexOf(current), buttons.length, "both");
    if (next === undefined) return;
    event.preventDefault();
    pick(next);
    buttons[next]?.focus();
  };
  show();
  // A page that the browser kept while the reader changed the theme on another.
  addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    applyStored();
    show();
  });
});
