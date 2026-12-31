/**
 * What a submitted HTML page gets for the line `<script src="botdepot.js"></script>`: BotDepot's
 * look on the browser's own text and controls, its colors as variables, designs to choose from,
 * `botdepot.updateModelContext`, and reports of script errors. Guide `agent-page` describes it to agents, and
 * `docs/interface-page.md` is the contract.
 */

/** Light and dark value of each `--bd-*` color, from `theme.stylex.ts`; a test compares them. */
export const KIT_COLORS = {
  canvas: ["#ffffff", "#0a0c11"],
  surface: ["#f5f6f8", "#10131a"],
  surfaceRaised: ["#eceef2", "#161a23"],
  surfaceHover: ["#e4e7ec", "#1d222d"],
  border: ["#c9ced8", "#2c3242"],
  borderControl: ["#767f90", "#737e98"],
  text: ["#11141b", "#eef1f7"],
  textMuted: ["#4f5868", "#959eb0"],
  accent: ["#3d4fd6", "#8b9bff"],
  accentSurface: ["#ccd3f7", "#262d52"],
  error: ["#a61e1e", "#f59e9e"],
  warning: ["#7a4f00", "#f0c46c"],
  success: ["#1a6b48", "#7fd8b4"],
  category1: ["#a36e00", "#c3881e"],
  category2: ["#2173bf", "#77b9fe"],
  category3: ["#ba0a53", "#ff94ac"],
  category4: ["#6e1a94", "#b86ae3"],
};

const variables = Object.entries(KIT_COLORS).map(([name, [light, dark]]) => ({
  name: `--bd-${name.replace(/[A-Z]|\d/g, (c) => `-${c.toLowerCase()}`)}`,
  value: `light-dark(${light}, ${dark})`,
}));

/** Typed as colors, so that a script reads the color in use, which a canvas needs, and not `light-dark()`. */
const TYPES = variables
  .map(
    ({ name }) => `@property ${name} { syntax: "<color>"; inherits: true; initial-value: #000; }`,
  )
  .join("\n");

/**
 * The arrow of a `select`, since the browser's own ignores the padding and touches the edge. A
 * picture cannot read the variables, so its one color is readable on light and dark.
 */
const CHEVRON = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="${KIT_COLORS.borderControl[0]}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>`,
)}`;

/** In a layer, so that any style of the page itself wins. */
const STYLE = `@layer botdepot {
:root { ${variables.map(({ name, value }) => `${name}: ${value};`).join(" ")} }
* { box-sizing: border-box; }
body { margin: 0; padding: 20px; font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: var(--bd-text); background: var(--bd-canvas); }
h1, h2, h3 { margin: 24px 0 8px; font-size: 14px; font-weight: 600; line-height: 1.3; }
h1 { font-size: 18px; }
h2 { font-size: 16px; }
:is(h1, h2, h3):first-child { margin-top: 0; }
small { font-size: 12px; color: var(--bd-text-muted); }
table { border-collapse: collapse; }
th, td { padding: 6px 12px; border-bottom: 1px solid var(--bd-border); text-align: left; vertical-align: top; }
th { font-weight: 600; }
button, input, select, textarea { font: inherit; color: inherit; accent-color: var(--bd-accent); }
button, select, textarea, input:not([type=radio], [type=checkbox], [type=range], [type=color], [type=file]) { min-height: 32px; padding: 4px 12px; border: 1px solid var(--bd-border-control); border-radius: 6px; background: var(--bd-canvas); }
select:not([multiple], [size]) { appearance: none; padding-right: 32px; background: var(--bd-canvas) url("${CHEVRON}") no-repeat right 10px center; }
button { border-color: var(--bd-border); background: var(--bd-surface-raised); font-weight: 500; cursor: pointer; }
button:hover { background: var(--bd-surface-hover); }
button[aria-pressed=true] { border-color: var(--bd-accent); background: var(--bd-accent-surface); }
button:disabled { opacity: 0.45; cursor: default; }
:focus-visible { outline: 2px solid var(--bd-accent); outline-offset: 2px; }
.options { display: grid; gap: 16px; }
.option { display: block; padding: 14px; border: 2px solid var(--bd-border); border-radius: 12px; font-weight: 600; cursor: pointer; }
.option:has(:checked) { border-color: var(--bd-accent); }
.option > :not(input) { margin-top: 10px; font-weight: 400; }
}`;

/**
 * Posts each distinct script error and each request the sandbox blocks to the app, at most 10, so
 * that an error in a loop does not flood it. Leaves out what is harmless: a `ResizeObserver` that
 * runs again in the next frame, and what the page itself aborted.
 */
const ERRORS = `{ const sent = new Set();
const report = (text) => { if (sent.size < 10 && !sent.has(text)) { sent.add(text); parent.postMessage({ method: "notifications/message", params: { level: "error", data: text } }, "*"); } };
const at = (url, line) => !line ? "" : url && url.split("?")[0] !== location.href.split(/[?#]/)[0] ? " (" + url + ":" + line + ")" : " (line " + line + ")";
addEventListener("error", (e) => { if (!/^ResizeObserver loop/.test(e.message)) report(e.message + at(e.filename, e.lineno)); });
addEventListener("unhandledrejection", (e) => { if (e.reason?.name !== "AbortError") report("Unhandled rejection: " + e.reason); });
addEventListener("securitypolicyviolation", (e) => report("Blocked by the sandbox: " + e.blockedURI + " (" + e.effectiveDirective + ")" + at(e.sourceFile, e.lineNumber))); }`;

const SCRIPT = `document.documentElement.style.colorScheme = new URLSearchParams(location.search).get("theme") || "light dark";
window.botdepot = { updateModelContext: (text) => parent.postMessage({ method: "ui/update-model-context", params: { content: [{ type: "text", text: String(text ?? "") }] } }, "*") };`;

/** On one line, so that errors name the lines of the page as the agent wrote it. */
const KIT = `<style>${TYPES}${STYLE}</style><script>${SCRIPT}${ERRORS}</script>`.replaceAll(
  "\n",
  " ",
);
const KIT_LINE = /<script\s+src=(["']?)(?:\.\/)?botdepot\.js\1\s*><\/script>/i;

/** `page` with its `botdepot.js` line replaced by the kit; a page without the line is unchanged. */
export function withPageKit(page: Buffer): Buffer {
  // One character for each byte, which keeps every other byte in any encoding. The kit is ASCII.
  const text = page.toString("latin1");
  return KIT_LINE.test(text)
    ? Buffer.from(
        text.replace(KIT_LINE, () => KIT),
        "latin1",
      )
    : page;
}
