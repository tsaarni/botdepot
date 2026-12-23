/** The `#anchor`s that lead to a heading or to a diagram element of a document or reply. */

/** Separates a figure id from an element inside it: `system-map--api`. */
const elementSeparator = "--";

/** Convert heading text into a lowercase URL-friendly anchor slug. */
export function headingSlug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** The anchor of `element` inside the diagram `figure`, or of the whole diagram without one. */
export function elementAnchor(figure: string, element?: string): string {
  return element ? `${figure}${elementSeparator}${element}` : figure;
}

/** Parse a `#hash` into a normalized anchor target and optional `figure--element` pair. */
export function parseAnchorTarget(rawHash: string): {
  target: string;
  collapsed: string;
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
  const collapsed = target.replace(/-+/g, "-");
  const sepIdx = target.indexOf(elementSeparator);
  const diagramElement =
    sepIdx > 0 && sepIdx + elementSeparator.length < target.length
      ? {
          figure: target.slice(0, sepIdx),
          element: target.slice(sepIdx + elementSeparator.length),
        }
      : undefined;
  return { target, collapsed, ...(diagramElement ? { diagramElement } : {}) };
}
