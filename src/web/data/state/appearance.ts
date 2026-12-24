/**
 * Color scheme lifecycle: the server's `ui.colorScheme` (System, Light, or Dark) applied to
 * the document root. The last value is kept in `localStorage` so the first paint has the right
 * colors before the server's `server.info` arrives.
 */
import * as stylex from "@stylexjs/stylex";
import { useSyncExternalStore } from "react";
import type { ColorScheme } from "../../../protocol/ws-ui.ts";
import { lightTheme } from "../../base/style/theme.stylex.ts";
import { browserPreferences, createStoredValue } from "./stored-value.ts";

/** The last scheme the server sent, for the first paint of the next page load. */
const cachedScheme = createStoredValue<ColorScheme>(
  browserPreferences,
  "botdepot:color-scheme",
  (raw) => (raw === "light" || raw === "dark" ? raw : "system"),
  (scheme) => scheme === "system",
);
let systemLightQuery: MediaQueryList | undefined;
/** Asked for on first use, since exported documents load this module without a browser. */
function systemLight(): MediaQueryList {
  systemLightQuery ??= window.matchMedia("(prefers-color-scheme: light)");
  return systemLightQuery;
}
const lightClasses = (stylex.props(lightTheme).className ?? "").split(" ").filter(Boolean);

let current: ColorScheme = "system";
const listeners = new Set<() => void>();

/** Apply the resolved theme classes, Shiki appearance attribute, and browser theme-color. */
function apply() {
  const appearance = current === "system" ? (systemLight().matches ? "light" : "dark") : current;
  const root = document.documentElement;
  for (const name of lightClasses) root.classList.toggle(name, appearance === "light");
  root.dataset.appearance = appearance;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", getComputedStyle(root).backgroundColor);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The appearance shown, `light` or `dark`, for what cannot follow the theme's variables. */
export function useAppearance(): string {
  return useSyncExternalStore(
    subscribe,
    () => document.documentElement.dataset.appearance ?? "",
    () => "",
  );
}

/** Install the cached color scheme before React mounts, and follow the OS while it is "system". */
export function installColorScheme() {
  current = cachedScheme.get();
  apply();
  systemLight().addEventListener("change", () => {
    if (current === "system") apply();
  });
}

/** Apply the color scheme the server sends, and cache it for the next page load. */
export function applyColorScheme(scheme: ColorScheme) {
  if (scheme === current) return;
  current = scheme;
  apply();
  cachedScheme.set(scheme);
}
