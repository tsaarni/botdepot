/**
 * The theme file's values for pictures, in the light and dark themes. StyleX's functions throw
 * outside its compiler, so the theme file is loaded with a stub.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { colorTokens, type DashToken, type Paint, type StrokeToken } from "../diagram/paint.ts";

type Value = string | Record<string, string>;
/** Theme roles by name: one value, or values by condition such as print. */
export type Roles = Record<string, Value>;

/** The theme file's roles and constants. */
export interface Themes {
  /** The roles with the dark theme's values, the default. */
  theme: Roles;
  lightTheme: Roles;
  stroke: Record<string, string>;
  dash: Record<string, string>;
  fontSize: Record<string, string>;
  fontWeight: Record<string, string>;
  space: Record<string, string>;
  sizes: Record<string, string>;
}

/** A theme a picture is painted in. */
export type PictureTheme = "light" | "dark";

/** The themes a picture can be painted in. */
export const pictureThemes: readonly PictureTheme[] = ["light", "dark"];

/**
 * The roles and constants of the theme file at `themeFile`. The file is copied to a temporary
 * directory first, because Node strips types only from files outside node_modules.
 */
export async function loadThemes(themeFile: string): Promise<Themes> {
  const text = readFileSync(themeFile, "utf8").replace(
    'import * as stylex from "@stylexjs/stylex";',
    "const stylex = { defineVars: (v: any) => v, defineConsts: (v: any) => v, createTheme: (_: unknown, v: any) => v };",
  );
  const dir = mkdtempSync(path.join(os.tmpdir(), "theme-values-"));
  try {
    const file = path.join(dir, "theme.ts");
    writeFileSync(file, text);
    return await import(pathToFileURL(file).href);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A role's color, its default value when it has one per condition. */
function colorOf(roles: Roles, token: string, theme: PictureTheme): string {
  const value = roles[token];
  const color = typeof value === "string" ? value : value?.default;
  if (!color?.startsWith("#")) throw new Error(`The ${theme} theme has no color ${token}.`);
  return color;
}

/** The paint table's tokens as each theme's literal values. */
export function picturePaints(themes: Themes): Record<PictureTheme, Paint> {
  const stroke = Object.fromEntries(
    Object.entries(themes.stroke).map(([name, value]) => [name, Number.parseFloat(value)]),
  ) as Record<StrokeToken, number>;
  const dash = themes.dash as Record<DashToken, string>;
  const paint = (roles: Roles, theme: PictureTheme): Paint => ({
    colors: Object.fromEntries(
      colorTokens.map((token) => [token, colorOf(roles, token, theme)]),
    ) as Paint["colors"],
    stroke,
    dash,
  });
  return { light: paint(themes.lightTheme, "light"), dark: paint(themes.theme, "dark") };
}
