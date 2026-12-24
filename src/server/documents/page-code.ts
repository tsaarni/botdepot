/** The colors of code on an exported page: one short class for each look, and few elements. */

export interface ColoredCode {
  bodies: string[];
  css: string;
}

/** A highlighted token as `renderTokens` writes it. Its text is escaped, so it holds no tag. */
const TOKEN = '<span data-shiki-token=""(?: class="[^"]*")?(?: style="[^"]*")?>[^<]*</span>';
const TOKEN_PARTS = /<span data-shiki-token=""(?: class="([^"]*)")?(?: style="([^"]*)")?>([^<]*)</g;
/** The tokens of a line, after the opening tag of the element that holds only them. */
const LINE = new RegExp(`<([a-z]+)([^<>]*)>((?:${TOKEN})+)(?=</)`, "g");

interface Run {
  /** Classes beside the color, such as those of changed text in a diff. */
  classes: string;
  /** The token's style: its colors in both themes, and bold or italic. */
  look: string;
  text: string;
}

/**
 * Replaces each token's two color variables with a class. Neighbors of one look share an element,
 * and a line's element itself takes the look most of its runs have, so these need none. The pages
 * `bodies` share the classes.
 */
export function colorCode(bodies: readonly string[]): ColoredCode {
  const names = new Map<string, string>();
  const nameOf = (look: string) => {
    const name = names.get(look) ?? `k${names.size + 1}`;
    names.set(look, name);
    return name;
  };
  const line = (_: string, tag: string, given: string, tokens: string) => {
    const runs = lineRuns(tokens);
    const base = baseLook(runs);
    const attributes = base ? withClass(given, nameOf(base)) : given;
    const spans = runs.map(({ classes, look, text }) => {
      const all = [classes, look && look !== base ? nameOf(look) : ""].filter(Boolean).join(" ");
      return all ? `<span class="${all}">${text}</span>` : text;
    });
    return `<${tag}${attributes}>${spans.join("")}`;
  };
  return { bodies: bodies.map((body) => body.replace(LINE, line)), css: lookRules(names) };
}

function lineRuns(tokens: string): Run[] {
  const runs: Run[] = [];
  for (const [, classes = "", look = "", text = ""] of tokens.matchAll(TOKEN_PARTS)) {
    const last = runs.at(-1);
    // Spaces show no color, so they join what is before them.
    if (last && last.classes === classes && (last.look === look || !text.trim())) last.text += text;
    else runs.push({ classes, look, text });
  }
  return runs;
}

function baseLook(runs: readonly Run[]): string {
  // A run without a look of its own would inherit this one.
  if (runs.some((run) => !run.look)) return "";
  const counts = new Map<string, number>();
  // The other runs would inherit bold or italic too, which their color does not undo.
  for (const { classes, look } of runs)
    if (!classes && !look.includes("font-")) counts.set(look, (counts.get(look) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
}

function withClass(attributes: string, name: string): string {
  return / class="/.test(attributes)
    ? attributes.replace(/ class="/, ` class="${name} `)
    : `${attributes} class="${name}"`;
}

function lookRules(names: ReadonlyMap<string, string>): string {
  // The same queries as for `[data-shiki-token]` in `styles.css`.
  const light: string[] = [];
  const rules = [...names].map(([look, name]) => {
    const kept = look.split(";").flatMap((declaration) => {
      const color = /^--(sd|sl):(.*)$/.exec(declaration);
      if (!color) return [declaration];
      if (color[1] === "sd") return [`color:${color[2]}`];
      light.push(`.${name}{color:${color[2]}}`);
      return [];
    });
    return `.${name}{${kept.join(";")}}`;
  });
  return `${rules.join("")}${light.length ? `@media (prefers-color-scheme: light), print{${light.join("")}}` : ""}`;
}
