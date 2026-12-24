/** The stylesheet of an exported page: a small CSS reader, and the rules a page's HTML can match. */

/** A rule or at-rule with a block: its selector or query, and what the block holds, in order. */
export interface CssRule {
  prelude: string;
  /** Declarations and block-less at-rules as text, without the `;`, and nested rules. */
  items: CssItem[];
}
export type CssItem = string | CssRule;

/** Names a page's elements use, which decide what rules can match. */
export interface MarkupNames {
  classes: ReadonlySet<string>;
  /** Tag names in lower case. */
  tags: ReadonlySet<string>;
}

/** Reads a stylesheet that is valid CSS. Comments are dropped. */
export function parseCss(css: string): CssItem[] {
  let at = 0;
  const block = (): CssItem[] => {
    const items: CssItem[] = [];
    let text = "";
    let parens = 0;
    const flush = () => {
      const item = text.replace(/\s*\n\s*/g, " ").trim();
      text = "";
      return item;
    };
    while (at < css.length) {
      const char = css[at] as string;
      if (char === '"' || char === "'" || char === "\\") {
        const start = at;
        at += 1;
        if (char !== "\\")
          for (; at < css.length && css[at] !== char; at += 1) if (css[at] === "\\") at += 1;
        at += 1;
        text += css.slice(start, at);
        continue;
      }
      if (css.startsWith("/*", at)) {
        const end = css.indexOf("*/", at + 2);
        at = end < 0 ? css.length : end + 2;
        continue;
      }
      at += 1;
      if (char === "(") parens += 1;
      else if (char === ")") parens -= 1;
      if (parens > 0 || !";{}".includes(char)) {
        text += char;
        continue;
      }
      const item = flush();
      if (char === "{") items.push({ prelude: item, items: block() });
      else if (item) items.push(item);
      if (char === "}") return items;
    }
    const rest = flush();
    if (rest) items.push(rest);
    return items;
  };
  return block();
}

/** Items as compact CSS. */
export function formatCss(items: readonly CssItem[]): string {
  return items
    .map((item, i) => {
      if (typeof item === "object") return `${item.prelude}{${formatCss(item.items)}}`;
      const text = item.replace(/^([\w-]+)\s*:\s*/, "$1:");
      return i < items.length - 1 || item.startsWith("@") ? `${text};` : text;
    })
    .join("");
}

/** At-rules whose block holds rules, so it goes away when none of them stays. */
const GROUPS = /^@(media|supports|layer|container|scope|starting-style|-moz-document)\b/;
/** At-rules that other rules use by name. */
const NAMED = /^@(?:keyframes|property)\s+(\S+)/;

/**
 * The rules of a stylesheet that can match an element of `html`, whose names are in `names`. A
 * rule goes when its selector needs a class or a tag the page lacks. What a selector says beyond
 * that, such as ancestors and states, only keeps it. Then unused variables and animations go.
 */
export function usedCss(items: readonly CssItem[], names: MarkupNames, html: string): CssItem[] {
  let kept = matching(items, names);
  // A variable can be used by one that then goes itself.
  for (let size = -1; ; ) {
    const css = formatCss(kept);
    if (css.length === size) return kept;
    size = css.length;
    const variables = new Set(
      [...`${css}${html}`.matchAll(/var\(\s*(--[\w-]+)/g)].map((match) => match[1] as string),
    );
    kept = referenced(kept, variables, css);
  }
}

function matching(items: readonly CssItem[], names: MarkupNames): CssItem[] {
  return items.flatMap((item): CssItem[] => {
    if (typeof item === "string") return [item];
    if (GROUPS.test(item.prelude)) {
      const inner = matching(item.items, names);
      return inner.length ? [{ ...item, items: inner }] : [];
    }
    if (item.prelude.startsWith("@")) return [item];
    const selectors = splitList(item.prelude).filter((selector) => canMatch(selector, names));
    return selectors.length ? [{ ...item, prelude: selectors.join(",") }] : [];
  });
}

function referenced(
  items: readonly CssItem[],
  variables: ReadonlySet<string>,
  css: string,
): CssItem[] {
  return items.flatMap((item): CssItem[] => {
    if (typeof item === "string") {
      const variable = /^(--[\w-]+)\s*:/.exec(item)?.[1];
      return variable && !variables.has(variable) ? [] : [item];
    }
    const name = NAMED.exec(item.prelude)?.[1];
    if (name) {
      const used = name.startsWith("--")
        ? variables.has(name)
        : new RegExp(`animation[^;}]*[\\s:,]${name.replace(/[^\w-]/g, "\\$&")}(?![\\w-])`).test(
            css,
          );
      return used ? [item] : [];
    }
    const inner = referenced(item.items, variables, css);
    return inner.length ? [{ ...item, items: inner }] : [];
  });
}

/** Splits a selector list or a value at its commas outside parentheses and strings. */
export function splitList(list: string): string[] {
  const parts = list.match(
    /(?:[^,("']|"[^"]*"|'[^']*'|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))+/g,
  );
  return (parts ?? []).map((part) => part.trim());
}

/** The classes and tags that something needs. */
export interface SelectorNames {
  classes: string[];
  tags: string[];
}

/** A selector without its attributes, states, and pseudo-elements. */
function plainSelector(selector: string): string {
  let plain = selector.replace(/\[[^\]]*\]/g, "").replace(/::?[\w-]+(?![\w(-])/g, "");
  // What is inside `:is()`, `:not()`, and the like may be an alternative or an exception.
  for (let before = ""; before !== plain; ) {
    before = plain;
    plain = plain.replace(/(?:::?[\w-]+)?\([^()]*\)/g, "");
  }
  return plain.trim();
}

/** The classes and tags a selector needs, on any element it names. */
function selectorNames(selector: string): SelectorNames {
  const plain = plainSelector(selector);
  const classes = [...plain.matchAll(/\.([\w-]+)/g)].map((match) => match[1] as string);
  const tags = [...plain.matchAll(/(?<![\w.#-])[a-z][\w-]*/gi)].map(([tag]) => tag.toLowerCase());
  return { classes, tags };
}

/** The classes and tags of the element a selector styles, the last one it names. */
export function subjectNames(selector: string): SelectorNames {
  return selectorNames(
    plainSelector(selector)
      .split(/[\s>+~]+/)
      .at(-1) ?? "",
  );
}

function canMatch(selector: string, names: MarkupNames): boolean {
  if (selector.includes("\\")) return true;
  const { classes, tags } = selectorNames(selector);
  return (
    classes.every((name) => names.classes.has(name)) && tags.every((tag) => names.tags.has(tag))
  );
}
