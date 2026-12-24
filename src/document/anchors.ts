/** The `#anchor`s that lead to a heading or to a diagram element of a document or reply. */

/** Separates a figure id from an element inside it: `system-map--api`. */
const elementSeparator = "--";

/** The anchor GitHub gives a heading with this text: `A & B` is `a--b`. Letters of any script stay. */
export function headingSlug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{M}\p{Nd}\p{Pc} -]/gu, "")
    .replaceAll(" ", "-");
}

/** An anchor as links may misspell it, with single dashes: `#a-b` finds `a--b`, and the reverse. */
export function looseAnchor(anchor: string): string {
  return anchor.replace(/-+/g, "-").replace(/^-|-$/g, "");
}

/**
 * Gives the headings of one file, in their order, an anchor each, numbered as GitHub does: `setup`,
 * `setup-1`, and past one that another heading's own text takes. Empty for text without a slug.
 */
export function headingAnchors(): (text: string) => string {
  /** Each anchor given so far, with the last number tried after it. */
  const given = new Map<string, number>();
  return (text) => {
    const slug = headingSlug(text);
    if (!slug) return "";
    let anchor = slug;
    let number = given.get(slug) ?? 0;
    while (given.has(anchor)) {
      number += 1;
      anchor = `${slug}-${number}`;
    }
    if (number) given.set(slug, number);
    given.set(anchor, 0);
    return anchor;
  };
}

/** The anchor of `element` inside the diagram `figure`, or of the whole diagram without one. */
export function elementAnchor(figure: string, element?: string): string {
  return element ? `${figure}${elementSeparator}${element}` : figure;
}

/** Parse a `#hash` into a normalized anchor target and optional `figure--element` pair. */
export function parseAnchorTarget(rawHash: string): {
  target: string;
  loose: string;
  diagramElement?: { figure: string; element: string };
} | null {
  const stripped = rawHash.replace(/^#/, "").trim();
  if (!stripped) return null;
  let decoded = stripped;
  try {
    decoded = decodeURIComponent(stripped);
  } catch {
    // Keep raw hash if malformed percent-encoding.
  }
  const target = decoded.toLowerCase();
  const sepIdx = target.indexOf(elementSeparator);
  const diagramElement =
    sepIdx > 0 && sepIdx + elementSeparator.length < target.length
      ? {
          figure: target.slice(0, sepIdx),
          element: target.slice(sepIdx + elementSeparator.length),
        }
      : undefined;
  return { target, loose: looseAnchor(target), ...(diagramElement ? { diagramElement } : {}) };
}

/** What a `#link` in a document can go to. */
export interface DocumentAnchors {
  headings: ReadonlySet<string>;
  /** Figure ids in lower case. */
  figures: ReadonlySet<string>;
}

/**
 * The anchor that the link `hash` goes to, found as the file viewer finds it; undefined when there
 * is none. `#figure--element` gives the figure.
 */
export function matchAnchor(
  { headings, figures }: DocumentAnchors,
  hash: string,
): string | undefined {
  const parsed = parseAnchorTarget(hash);
  if (!parsed) return undefined;
  const { target, loose, diagramElement } = parsed;
  if (headings.has(target) || figures.has(target)) return target;
  if (diagramElement && figures.has(diagramElement.figure)) return diagramElement.figure;
  return loose
    ? [...headings, ...figures].find((anchor) => looseAnchor(anchor) === loose)
    : undefined;
}
