/** Pure heading-slug and `#anchor` target parsers for in-session navigation. */
import { elementSeparator } from "../../../document/address.ts";

/** Convert heading text into a lowercase URL-friendly anchor slug. */
export function headingSlug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/^-+|-+$/g, "");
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
