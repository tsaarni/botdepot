/** Short class names for exported pages: one for each set of classes that elements have together. */
import type { CssItem } from "./page-css.ts";

/** A shadow root, which has styles of its own, a script with its data, or the opening tag of an element. */
const PARTS =
  /(<template shadowrootmode[^>]*>.*?<\/template>|<script\b[^>]*>.*?<\/script>)|<[a-z][\w-]*(?:\s+[^\s=<>"/]+(?:="[^"]*")?)*\s*\/?>/gis;

/**
 * Replaces the classes that `css` styles, a dozen on many elements, with one for the set of them.
 * Each rule then names the sets that its class is in, so the order and weight of the rules stay.
 * The pages `bodies` share the names. Classes in `kept` also stay in the rules as they are.
 */
export function mergeClasses(
  bodies: readonly string[],
  css: readonly CssItem[],
  kept: ReadonlySet<string>,
): { bodies: string[]; css: CssItem[] } {
  const styled = new Set<string>();
  mapClasses(css, (name) => {
    styled.add(name);
    return `.${name}`;
  });
  const sets = new Map<string, string>();
  const setsOf = new Map([...styled].map((name) => [name, kept.has(name) ? [name] : []]));
  const merge = (_: string, value: string) => {
    const names = [...new Set(value.split(/\s+/))];
    const own = names.filter((name) => styled.has(name)).sort();
    if (!own.length) return ` class="${value}"`;
    const key = own.join(" ");
    let set = sets.get(key);
    if (!set) {
      set = `s${sets.size + 1}`;
      sets.set(key, set);
      for (const name of own) setsOf.get(name)?.push(set);
    }
    return ` class="${[...names.filter((name) => !styled.has(name)), set].join(" ")}"`;
  };
  const merged = bodies.map((body) =>
    body.replace(PARTS, (part, whole?: string) =>
      whole ? part : part.replace(/ class="([^"]*)"/, merge),
    ),
  );
  const rules = mapClasses(css, (name) => {
    const all = (setsOf.get(name) ?? []).map((set) => `.${set}`);
    // A rule can name a class that no element has, such as in `:not()`.
    return all.length > 1 ? `:is(${all.join(",")})` : (all[0] ?? `.${name}`);
  });
  return { bodies: merged, css: rules };
}

/** `items` with what `change` returns for each class in a selector. */
function mapClasses(items: readonly CssItem[], change: (name: string) => string): CssItem[] {
  return items.map((item) =>
    typeof item === "string"
      ? item
      : {
          prelude: item.prelude.startsWith("@")
            ? item.prelude
            : item.prelude.replace(/"[^"]*"|'[^']*'|\.([a-z_][\w-]*)/gi, (text, name?: string) =>
                name ? change(name) : text,
              ),
          items: mapClasses(item.items, change),
        },
  );
}
