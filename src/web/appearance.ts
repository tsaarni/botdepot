/**
 * Color scheme lifecycle: the server's `appearance.colorScheme` (System, Light, or Dark) applied to
 * the document root. The last value is kept in `localStorage` so the first paint has the right
 * colors before the server's `server.info` arrives.
 */
import * as stylex from "@stylexjs/stylex";
import type { ColorScheme } from "../protocol/ws-ui.ts";
import { lightTheme } from "./style/theme.stylex.ts";

const storageKey = "botdepot:color-scheme";
const systemLight = window.matchMedia("(prefers-color-scheme: light)");
const lightClasses = (stylex.props(lightTheme).className ?? "").split(" ").filter(Boolean);

let current: ColorScheme = "system";

function cachedColorScheme(): ColorScheme {
  try {
    const stored = localStorage.getItem(storageKey);
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
}

/** Apply the resolved theme classes, Shiki appearance attribute, and browser theme-color. */
function apply() {
  const appearance = current === "system" ? (systemLight.matches ? "light" : "dark") : current;
  const root = document.documentElement;
  for (const name of lightClasses) root.classList.toggle(name, appearance === "light");
  root.dataset.appearance = appearance;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", getComputedStyle(root).backgroundColor);
}

/** Install the cached color scheme before React mounts, and follow the OS while it is "system". */
export function installColorScheme() {
  current = cachedColorScheme();
  apply();
  systemLight.addEventListener("change", () => {
    if (current === "system") apply();
  });
}

/** Apply the color scheme the server sends, and cache it for the next page load. */
export function applyColorScheme(scheme: ColorScheme) {
  if (scheme === current) return;
  current = scheme;
  apply();
  try {
    if (scheme === "system") localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, scheme);
  } catch {
    // Ignore storage errors.
  }
}
