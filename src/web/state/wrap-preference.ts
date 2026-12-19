/**
 * Whether long lines wrap in code blocks, excerpts, and the file viewer's source. Prose languages start wrapped and code
 * does not; the reader's last choice for each of the two kinds is kept in this browser and
 * applies to every block of that kind.
 */
import { browserPreferences, createStoredValue, isObject, useStoredValue } from "./stored-value.ts";

/** Prose languages whose views wrap long lines until the reader turns wrapping off. */
const WRAPPED_LANGUAGES = new Set(["markdown", "mdx", "text"]);

type WrapKind = "prose" | "code";

const choices = createStoredValue<Partial<Record<WrapKind, boolean>>>(
  browserPreferences,
  "botdepot:wrap",
  (raw) => {
    if (!isObject(raw)) return {};
    const out: Partial<Record<WrapKind, boolean>> = {};
    if (typeof raw.prose === "boolean") out.prose = raw.prose;
    if (typeof raw.code === "boolean") out.code = raw.code;
    return out;
  },
  (value) => Object.keys(value).length === 0,
);

function wrapKind(language: string | undefined): WrapKind {
  return WRAPPED_LANGUAGES.has(language || "text") ? "prose" : "code";
}

/** Whether a view of `language` wraps, and a toggle that keeps the choice for its kind. */
export function useWrap(language: string | undefined): [wrap: boolean, toggle: () => void] {
  const kind = wrapKind(language);
  const wrap = useStoredValue(choices)[kind] ?? kind === "prose";
  return [wrap, () => choices.set({ ...choices.get(), [kind]: !wrap })];
}
