/**
 * The edge line grammar shared by `edges`, sequences, and timelines:
 * `a, b -> c -> d: label`. A line is `-` solid or `.` dashed; `>` is a filled head, `>>` open.
 */
import type { Head } from "./types.ts";

export interface ArrowLine {
  /** Each hop's ends: every `from` joins every `to`. */
  hops: Array<{ from: string[]; to: string[] }>;
  dashed: boolean;
  head?: Head;
  tail?: Head;
  label?: string;
}

const spaced = /\s(<<|<)?(-+|\.+)(>>|>)?\s/;

/** Whether `text` holds a spaced arrow, as `a -> b`, before any label. */
export const isArrow = (text: string) => spaced.test(text.split(":")[0] ?? "");

/**
 * The look of a line drawn from parent to child in the style `style` (`->`, `<-`, `..>`), or
 * undefined when it is no arrow. `<-` puts its head at the parent, as a tail.
 */
export function connector(style: string): Pick<ArrowLine, "dashed" | "head" | "tail"> | undefined {
  const a = parseArrow(`a ${style} b`);
  if (typeof a === "string") return undefined;
  const reversed = a.hops[0]?.from[0] === "b";
  return {
    dashed: a.dashed,
    ...(!reversed && a.head && { head: a.head }),
    ...((reversed ? a.head : a.tail) && { tail: reversed ? a.head : a.tail }),
  };
}
const tight = /(<<|<)?(-+|\.{2,})(>>|>)|(<<|<)(-+|\.{2,})/;

/** Parse one edge line, or return an error message that says what a line looks like. */
export function parseArrow(text: string): ArrowLine | string {
  const colon = text.indexOf(":");
  const body = colon < 0 ? text : text.slice(0, colon);
  const label = colon < 0 ? undefined : text.slice(colon + 1).trim() || undefined;
  const pattern = spaced.test(body) ? spaced : tight;
  const parts: string[] = [];
  let arrow: RegExpExecArray | null = null;
  let rest = ` ${body} `;
  for (let m = pattern.exec(rest); m; m = pattern.exec(rest)) {
    arrow ??= m;
    parts.push(rest.slice(0, m.index));
    rest = rest.slice(m.index + m[0].length);
  }
  parts.push(rest);
  if (!arrow || parts.length < 2)
    return `"${text}" has no arrow. Write "from -> to: label", with spaces around the arrow.`;
  const ends = parts.map((p) =>
    p
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  if (ends.some((e) => e.length === 0)) return `"${text}" has an arrow without an end.`;
  const hops = ends.slice(1).map((to, i) => ({ from: ends[i] as string[], to }));
  const [, tail, line, head] = arrow[4] ? [arrow[0], arrow[4], arrow[5], undefined] : arrow;
  // `b <- a` is `a -> b`, so ids always run from the sender: `a->b`.
  if (tail && !head)
    return {
      hops: hops.reverse().map((h) => ({ from: h.to, to: h.from })),
      dashed: (line ?? "").startsWith("."),
      head: tail === "<" ? "filled" : "open",
      ...(label && { label }),
    };
  return {
    hops,
    dashed: (line ?? "").startsWith("."),
    ...(head && { head: head === ">" ? ("filled" as const) : ("open" as const) }),
    ...(tail && { tail: tail === "<" ? ("filled" as const) : ("open" as const) }),
    ...(label && { label }),
  };
}
