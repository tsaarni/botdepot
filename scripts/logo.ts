/** Writes the README logo files in assets/: `node scripts/logo.ts`. */

import { mkdirSync, writeFileSync } from "node:fs";
import { logoSvg } from "../src/shared/logo.ts";

/** The web app's text color for each background: the name, and the antennas that sit on the page. */
const themes = {
  light: { ink: "#11141b" },
  dark: { ink: "#eef1f7" },
};

mkdirSync("assets", { recursive: true });
for (const theme of ["light", "dark"] as const) {
  writeFileSync(`assets/logo-text-animated-${theme}.svg`, logoSvg(themes[theme].ink));
}
console.log("Wrote assets/logo-text-animated-light.svg and assets/logo-text-animated-dark.svg");
