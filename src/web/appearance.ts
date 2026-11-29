/** Theme lifecycle: System, Light, or Dark applied to the document root before first paint. */
import * as stylex from "@stylexjs/stylex";
import { useEffect, useState } from "react";
import { lightTheme } from "./style/theme.stylex.ts";

/** The user's theme choice; "system" follows the OS preference. */
export type ThemeChoice = "system" | "light" | "dark";

const storageKey = "botdepot:theme";
const systemLight = window.matchMedia("(prefers-color-scheme: light)");
const lightClasses = (stylex.props(lightTheme).className ?? "").split(" ").filter(Boolean);

function storedChoice(): ThemeChoice {
  try {
    const stored = localStorage.getItem(storageKey);
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
}

function resolveAppearance(choice: ThemeChoice): "dark" | "light" {
  if (choice === "system") return systemLight.matches ? "light" : "dark";
  return choice;
}

/** Apply the resolved theme classes, Shiki appearance attribute, and browser theme-color. */
function apply(choice: ThemeChoice) {
  const appearance = resolveAppearance(choice);
  const root = document.documentElement;
  for (const name of lightClasses) root.classList.toggle(name, appearance === "light");
  root.dataset.appearance = appearance;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", getComputedStyle(root).backgroundColor);
}

/** Install the saved theme before React mounts so the first paint has the right colors. */
export function installTheme() {
  apply(storedChoice());
}

/** Persist and apply a new theme choice immediately from a user event handler. */
function saveChoice(choice: ThemeChoice) {
  apply(choice);
  try {
    if (choice === "system") localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, choice);
  } catch {
    // Ignore storage errors.
  }
}

/** Theme choice state that syncs with the OS preference while set to "system". */
export function useThemeChoice() {
  const [choice, setChoiceState] = useState<ThemeChoice>(storedChoice);

  const setChoice = (next: ThemeChoice) => {
    saveChoice(next);
    setChoiceState(next);
  };

  useEffect(() => {
    if (choice !== "system") return;
    const follow = () => apply("system");
    systemLight.addEventListener("change", follow);
    return () => systemLight.removeEventListener("change", follow);
  }, [choice]);

  return [choice, setChoice] as const;
}
