/**
 * Sequences: participants in a row with lifelines, messages as arrow lines down the page,
 * activation bars from calls and replies, notes, and fragments (`alt`, `loop`, ...) as frames.
 * Gaps between participants grow so each message label fits between its lifelines.
 */
import type { ArrowLine } from "../arrow.ts";
import { type Json, type Kind, num, type WireOptions } from "../context.ts";
import { fonts, layout } from "../style.ts";
import { slug } from "../text.ts";
import type { Box, Frame, Scene, Style, Vec } from "../types.ts";
import { addWire, type WireSpec } from "../wires.ts";

const { barW, selfW, fragPad, tabRow } = layout.sequence;

interface Message {
  kind: "msg";
  id: string;
  from: number;
  to: number;
  line: ArrowLine;
  label: string;
  set: WireOptions;
}
interface Note {
  kind: "note";
  id: string;
  over: number[];
  text: string;
  style: Style;
}
interface Fragment {
  kind: "frag";
  id: string;
  op: string;
  style: Style;
  /** Each branch's id: the fragment's own for the first, `op-title` for the rest. */
  branches: Array<{ id: string; title?: string; entries: Entry[] }>;
}
type Entry = Message | Note | Fragment;

export const sequenceKind: Kind = {
  options: ["do", "numbered", "gap", "rowHeight", "hidden"],
  build(id, spec, ctx) {
    const names = Array.isArray(spec.sequence) ? spec.sequence.map(String) : [];
    const parts = names.map((n) => ctx.named(n, `sequence ${id}`, "box"));
    const pids = parts.map((p) => p?.id ?? "");
    const index = (name: string, where: string) =>
      ctx.indexOf(name, names, "participant", id, where, pids);
    const rowH = num(spec.rowHeight, layout.sequence.rowHeight);
    const baseGap = num(spec.gap, layout.sequence.gap);
    let number = 0;

    const parse = (list: unknown, where: string): Entry[] => {
      if (!Array.isArray(list)) {
        ctx.error("sequence", `${where}: entries are an array.`, [id]);
        return [];
      }
      const out: Entry[] = [];
      for (const item of list) {
        if (typeof item === "string" && /^note\s/.test(item)) {
          const m = /^note\s+([^:]+):\s*(.*)$/.exec(item);
          if (!m) {
            ctx.error("sequence", `"${item}": a note is "note api: text".`, [id]);
            continue;
          }
          const over = (m[1] as string)
            .split(",")
            .map((s) => index(s.trim(), item))
            .filter((i) => i >= 0);
          // `index` reported the unknown names; a note over no participant has no place.
          if (!over.length) continue;
          const nid = ctx.register(`note-${slug(m[2] as string)}`, "note");
          const style = ctx.style(ctx.options(nid), nid);
          out.push({ kind: "note", id: nid, over, text: m[2] as string, style });
        } else if (typeof item === "string") {
          const line = ctx.arrow(item, where);
          const hop = line?.hops[0];
          if (!line || !hop) continue;
          const from = index(hop.from[0] as string, item);
          const to = index(hop.to[0] as string, item);
          if (from < 0 || to < 0) continue;
          const mid = ctx.register(slug(line.label || `${pids[from]}-${pids[to]}`), "message");
          const set = ctx.wireOptions(mid);
          const label = set.label ?? line.label ?? "";
          number++;
          const numbered = spec.numbered ? `${number}. ${label}` : label;
          out.push({ kind: "msg", id: mid, from, to, line, label: numbered, set });
        } else if (item && typeof item === "object") {
          const [op, body] = Object.entries(item as Json)[0] ?? [];
          if (!op) continue;
          const list: Array<[string | undefined, unknown]> = Array.isArray(body)
            ? [[undefined, body]]
            : Object.entries((body as Json) ?? {});
          const branches: Fragment["branches"] = list.map(([title, entries]) => ({
            id: ctx.register(slug(`${op}-${title ?? ""}`), "fragment"),
            ...(title && { title }),
            entries: parse(entries, `${op} ${title ?? ""}`),
          }));
          const fid = branches[0]?.id ?? ctx.register(op, "fragment");
          out.push({
            kind: "frag",
            id: fid,
            op,
            branches,
            style: ctx.style(ctx.options(fid), fid),
          });
        }
      }
      return out;
    };
    const entries = parse(spec.do, `${id}.do`);

    // Centers: each gap grows until every label fits between its lifelines.
    const boxes = parts.map((p) => p?.box);
    const widths = boxes.map((b) => b?.w ?? 0);
    const need: number[] = widths
      .slice(1)
      .map((w, i) => (widths[i] as number) / 2 + baseGap + w / 2);
    const walk = (list: Entry[]) => {
      for (const e of list) {
        if (e.kind === "frag") for (const b of e.branches) walk(b.entries);
        if (e.kind !== "msg") continue;
        const lw = ctx.ts.width(e.label, fonts.edge) + 24;
        if (e.from === e.to) {
          if (e.from < need.length) need[e.from] = Math.max(need[e.from] as number, lw + selfW);
          continue;
        }
        const [a, b] = e.from < e.to ? [e.from, e.to] : [e.to, e.from];
        const have = need.slice(a, b).reduce((s, v) => s + v, 0);
        if (have < lw)
          for (let i = a; i < b; i++) need[i] = (need[i] as number) + (lw - have) / (b - a);
      }
    };
    walk(entries);
    const xs = [(widths[0] ?? 0) / 2];
    need.forEach((d, i) => {
      xs.push((xs[i] as number) + d);
    });
    const headH = Math.max(0, ...boxes.map((b) => b?.h ?? 0));

    // Rows: a dry run sizes the sequence; `place` runs the same walk with a scene.
    const run = (scene: Scene | undefined, ox: number, oy: number) => {
      const lx = (i: number) => ox + (xs[i] as number);
      let y = oy + headH + 28;
      // Where each open call starts, and its message.
      const open: { y: number; by: string }[][] = names.map(() => []);
      const isHidden = spec.hidden === true;
      const hide = (id: string, by: string | undefined) => {
        if (scene && isHidden && by) scene.hidden[id] = by;
      };
      // Who made each open call, so a reply is recognized by where it goes.
      const callers: number[][] = names.map(() => []);
      // The x extent of what each enclosing fragment holds, innermost last.
      const whole = {
        x0: ox,
        x1: ox + (xs[xs.length - 1] ?? 0) + (widths[widths.length - 1] ?? 0) / 2,
      };
      const extents: Array<{ x0: number; x1: number }> = [whole];
      const grow = (x0: number, x1: number) => {
        for (const e of extents) [e.x0, e.x1] = [Math.min(e.x0, x0), Math.max(e.x1, x1)];
      };
      const bars: Array<{ p: number; y0: number; y1: number; depth: number; by: string }> = [];
      const memberIds: string[] = [];
      const offset = (p: number) => Math.max(0, (open[p]?.length ?? 0) - 1) * 4;
      const emit = (list: Entry[]): number[] => {
        const touched: number[] = [];
        for (const e of list) {
          if (e.kind === "msg") {
            touched.push(e.from, e.to);
            memberIds.push(e.id);
            hide(e.id, e.id);
            const callerOpen = open[e.from]?.length ?? 0;
            const caller = callers[e.from]?.[(callers[e.from]?.length ?? 0) - 1];
            const reply =
              e.from !== e.to && (e.line.dashed || (e.line.head === "open" && caller === e.to));
            const async = !reply && e.line.head === "open";
            if (e.from === e.to) {
              // Out of the lifeline (or its open bar), around, and back into the new nested bar.
              const depth = (open[e.from]?.length ?? 0) + 1;
              const x = lx(e.from) + (callerOpen ? barW / 2 + offset(e.from) : 0);
              const back = lx(e.from) + barW / 2 + depth * 4;
              const out = Math.max(x, back) + selfW;
              const pts = [
                { x, y },
                { x: out, y },
                { x: out, y: y + 18 },
                { x: back, y: y + 18 },
              ];
              bars.push({ p: e.from, y0: y + 12, y1: y + 26, depth, by: e.id });
              // The label sits right of the loop, its middle at the loop's upper half.
              const at = (w: number, h: number) => ({ x: out + 8, y: y + 9 - h / 2, w, h });
              if (scene) addWire(scene, ctx.ts, wireSpec(e, pts), at);
              grow(x, out + 16 + ctx.ts.width(e.label, fonts.edge));
              y += rowH + 10;
              continue;
            }
            const dir = e.to > e.from ? 1 : -1;
            const fromX = lx(e.from) + (callerOpen ? (dir * barW) / 2 + offset(e.from) : 0);
            if (!reply && !async) {
              open[e.to]?.push({ y, by: e.id });
              callers[e.to]?.push(e.from);
            }
            if (reply) {
              callers[e.from]?.pop();
              const start = open[e.from]?.pop();
              if (start !== undefined)
                bars.push({
                  p: e.from,
                  y0: start.y,
                  y1: y,
                  depth: open[e.from]?.length ?? 0,
                  by: start.by,
                });
            }
            const toOpen = (open[e.to]?.length ?? 0) > 0;
            const toX = lx(e.to) - (toOpen ? (dir * barW) / 2 - offset(e.to) * 0 : 0);
            const pts = [
              { x: fromX, y },
              { x: toX, y },
            ];
            // The label is centered above the arrow.
            const at = (w: number, h: number) => ({
              x: (fromX + toX - w) / 2,
              y: y - 10 - h / 2,
              w,
              h,
            });
            if (scene) addWire(scene, ctx.ts, wireSpec(e, pts, reply, async), at);
            grow(Math.min(fromX, toX), Math.max(fromX, toX));
            y += rowH;
          } else if (e.kind === "note") {
            const xsOver = e.over.map(lx);
            const nw = Math.max(
              ctx.ts.width(e.text, fonts.small) + 24,
              xsOver.length > 1 ? Math.max(...xsOver) - Math.min(...xsOver) + 40 : 0,
            );
            const nh = fonts.small.size * fonts.lineHeight + 18;
            const cx = (Math.min(...xsOver) + Math.max(...xsOver)) / 2;
            memberIds.push(e.id);
            hide(e.id, e.id);
            scene?.shapes.push({
              id: e.id,
              kind: "note",
              rect: { x: cx - nw / 2, y: y - 12, w: nw, h: nh },
              lines: [{ text: e.text, x: cx, y: y - 12 + nh / 2, ...fonts.small }],
              passive: true,
              ...e.style,
            });
            grow(cx - nw / 2, cx + nw / 2);
            y += nh + 20;
            touched.push(...e.over);
          } else {
            const y0 = y - 18;
            y += tabRow;
            const dividers: Frame["dividers"] = [];
            const inside: number[] = [];
            // Each branch starts from the same open calls, so each may reply to them.
            const before = open.map((stack) => [...stack]);
            const beforeCallers = callers.map((stack) => [...stack]);
            const ext = { x0: Number.POSITIVE_INFINITY, x1: Number.NEGATIVE_INFINITY };
            extents.push(ext);
            const start = memberIds.length;
            e.branches.forEach((b, i) => {
              if (i > 0) {
                dividers.push({ y: y - 22, ...(b.title && { label: b.title }) });
                y += 8;
                before.forEach((stack, p) => {
                  open[p] = [...stack];
                  callers[p] = [...(beforeCallers[p] ?? [])];
                });
              }
              const first = memberIds.length;
              inside.push(...emit(b.entries));
              if (scene && i > 0) scene.groups[b.id] = memberIds.slice(first);
            });
            if (scene) scene.groups[e.id] = memberIds.slice(start);
            // It appears with the first message in it.
            hide(
              e.id,
              memberIds.slice(start).find((id) => scene?.hidden[id] === id),
            );
            const span = inside.length ? inside : names.map((_, i) => i);
            extents.pop();
            // Wide enough for its lifelines and for all it holds, nested frames included.
            const x0 = Math.min(lx(Math.min(...span)) - fragPad - 40, ext.x0 - fragPad);
            const x1 = Math.max(lx(Math.max(...span)) + fragPad + 40, ext.x1 + fragPad);
            grow(x0, x1);
            memberIds.push(e.id);
            scene?.frames.push({
              id: e.id,
              rect: { x: x0, y: y0, w: x1 - x0, h: y - y0 - 14 },
              tab: e.op,
              ...(e.branches[0]?.title && { title: e.branches[0].title }),
              dividers,
              ...e.style,
            });
            touched.push(...span);
            y += 14;
          }
        }
        return touched;
      };
      emit(entries);
      for (const [p, stack] of open.entries())
        for (const { y: y0, by } of stack) bars.push({ p, y0, y1: y0 + 16, depth: 0, by });
      const end = y;
      if (scene) {
        boxes.forEach((b, i) => {
          b?.place(scene, lx(i) - b.w / 2, oy + (headH - b.h));
        });
        names.forEach((_, i) => {
          const pid = pids[i] as string;
          const lid = ctx.register(`${pid}-lifeline`, "lifeline");
          scene.decos.push({ id: lid, cls: "lifeline", d: `M${lx(i)} ${oy + headH}V${end}` });
        });
        const count = new Map<number, number>();
        // Branches of an alt may each close the same call: keep its longest bar.
        const longest = new Map<string, (typeof bars)[number]>();
        for (const b of bars) {
          const k = `${b.p}|${b.y0}`;
          if ((longest.get(k)?.y1 ?? -1) < b.y1) longest.set(k, b);
        }
        for (const b of [...longest.values()].sort((u, v) => u.depth - v.depth)) {
          const k = (count.get(b.p) ?? 0) + 1;
          count.set(b.p, k);
          const x = lx(b.p) - barW / 2 + b.depth * 4;
          const barId = ctx.register(`${pids[b.p]}-active-${k}`, "bar");
          hide(barId, b.by);
          scene.decos.push({
            id: barId,
            cls: "bar",
            d: `M${x + 2} ${b.y0}h${barW - 4}q2 0 2 2V${b.y1 - 2}q0 2 -2 2h${4 - barW}q-2 0 -2 -2V${b.y0 + 2}q0 -2 2 -2Z`,
          });
        }
        scene.groups[id] = [...pids, ...memberIds];
      }
      return { h: end - oy, x0: whole.x0 - ox, x1: whole.x1 - ox };
    };
    // A dry run measures the sequence, frames and self-call labels included.
    const size = run(undefined, 0, 0);
    const box: Box = {
      w: size.x1 - size.x0,
      h: size.h + 8,
      ids: [id, ...pids],
      place: (scene, x, y) => void run(scene, x - size.x0, y),
    };
    return box;
  },
};

/** A message's wire: a reply is dashed with an open head, an async call has an open head. */
function wireSpec(e: Message, points: Vec[], reply = false, async = false): WireSpec {
  return {
    id: e.id,
    points,
    dashed: reply || e.line.dashed || e.set.dashed,
    head: reply || async ? "open" : (e.line.head ?? "filled"),
    label: e.label,
    ...e.set.style,
  };
}
