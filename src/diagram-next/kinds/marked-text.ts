/**
 * Marked text: a text block whose highlighted substrings or line ranges are members that edges
 * attach to and steps focus.
 */
import type { Json, Kind } from "../context.ts";
import { corner, fonts } from "../style.ts";
import { plain } from "../text.ts";
import type { Rect } from "../types.ts";

/** The outline of a mark. */
function roundedPath({ x, y, w, h }: Rect): string {
  const r = corner.mark;
  const arc = (dx: number, dy: number) => `a${r} ${r} 0 0 1 ${dx} ${dy}`;
  return `M${x + r} ${y}h${w - 2 * r}${arc(r, r)}v${h - 2 * r}${arc(-r, r)}h${2 * r - w}${arc(-r, -r)}v${2 * r - h}${arc(r, -r)}Z`;
}

/** `{"text": "...", "marks": {...}}`: text with highlighted substrings or lines as members. */
export const markedTextKind: Kind = {
  options: ["text", "mono", "id"],
  build(id, spec, ctx) {
    const text = typeof spec.text === "string" ? spec.text : "";
    const mono = spec.mono === true;
    const style = { ...fonts.small, size: fonts.label.size, weight: 400, mono };
    const lines = text.split("\n");
    // Marks find their text as drawn, links shown by their labels.
    const shown = lines.map(plain);
    const lh = style.size * fonts.lineHeight;
    const widths = lines.map((l) => ctx.ts.width(l, style));
    const w = Math.max(...widths) + 8;
    const h = lines.length * lh + 8;
    const marks = ctx.object(spec.marks, `${id}.marks`) ?? {};
    return {
      w,
      h,
      ids: [id, ...Object.keys(marks).map((k) => `${id}.${k}`)],
      place(scene, x, y) {
        const lineX = (i: number) => (mono ? x + 4 : x + w / 2 - (widths[i] as number) / 2);
        scene.shapes.push({
          id,
          kind: "text",
          rect: { x, y, w, h },
          lines: lines.map((t, i) => ({
            text: t,
            x: lineX(i),
            y: y + 4 + (i + 0.5) * lh,
            ...style,
            start: true,
          })),
          ...ctx.style(spec, id),
        });
        for (const [key, value] of Object.entries(marks)) {
          const mid = `${id}.${key}`;
          ctx.ids.set(mid, "member");
          const opts = ctx.options(mid, typeof value === "object" && value ? (value as Json) : {});
          let rect: Rect | undefined;
          if (typeof value === "string" || typeof opts.text === "string") {
            const needle = typeof value === "string" ? value : (opts.text as string);
            const i = shown.findIndex((l) => l.includes(needle));
            if (
              !needle ||
              i < 0 ||
              needle.includes("\n") ||
              plain(text).split(needle).length !== 2
            ) {
              ctx.error(
                "mark",
                `${mid}: "${needle}" must occur exactly once in the text. Mark a longer substring, or {"lines": n}.`,
                [mid],
              );
              continue;
            }
            const line = shown[i] as string;
            const before = ctx.ts.width(line.slice(0, line.indexOf(needle)), style);
            rect = {
              x: lineX(i) + before - 1,
              y: y + 4 + i * lh + 1,
              w: ctx.ts.width(needle, style) + 2,
              h: lh - 2,
            };
          } else if (opts.lines !== undefined) {
            const [a, b] = Array.isArray(opts.lines)
              ? (opts.lines as number[])
              : [opts.lines as number, opts.lines as number];
            if (!a || !b || a < 1 || b > lines.length || a > b) {
              ctx.error("mark", `${mid}: lines is n or [first, last], from 1 to ${lines.length}.`, [
                mid,
              ]);
              continue;
            }
            rect = { x: x + 1, y: y + 4 + (a - 1) * lh, w: w - 2, h: (b - a + 1) * lh };
          } else {
            ctx.error("mark", `${mid}: a mark is a substring or {"lines": n}.`, [mid]);
            continue;
          }
          const d = roundedPath(rect);
          scene.decos.unshift({ id: mid, cls: "mark", d, ...ctx.style(opts, mid) });
          const pin = typeof opts.pin === "number" && { pin: opts.pin };
          scene.shapes.push({
            id: mid,
            kind: "text",
            rect,
            lines: [],
            parent: id,
            passive: true,
            ...pin,
          });
        }
      },
    };
  },
};
