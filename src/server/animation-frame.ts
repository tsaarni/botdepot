/** The fixed page an `<Animation>` runs in: `animation-frame/` with its style, script, and fonts inlined. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Beside this module, or beside the bundled `dist/server.js` (copied by `vite.server.config.ts`). */
const FRAME_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "animation-frame");

/** The app's fonts, as Latin subsets. */
const FONTS = [
  {
    family: "Inter Variable",
    file: "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  },
  {
    family: "JetBrains Mono Variable",
    file: "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
  },
];

/** Fonts are inlined because the frame has an opaque origin, which may not load the app's files. */
function fontFaces(): string {
  const require = createRequire(import.meta.url);
  return FONTS.map(({ family, file }) => {
    const data = readFileSync(require.resolve(file)).toString("base64");
    return `@font-face{font-family:"${family}";src:url(data:font/woff2;base64,${data}) format("woff2");font-weight:100 900}`;
  }).join("");
}

let page: Buffer | undefined;

/** The page's HTML, read once. */
export function animationFramePage(): Buffer {
  if (!page) {
    const file = (name: string) => readFileSync(path.join(FRAME_DIR, name), "utf8");
    page = Buffer.from(
      file("frame.html")
        .replace("/*fonts*/", fontFaces)
        .replace("/*frame.css*/", () => file("frame.css"))
        .replace("/*frame.js*/", () => file("frame.js")),
    );
  }
  return page;
}
