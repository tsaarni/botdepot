/**
 * Timelines: lanes down the page, time across. Entries are strings: spans `w1 0-3: label`,
 * values `n 0-3 = 1`, events `a @2: read`. Flows name a moment on each lane, `w1@3 -> w2@3`,
 * and meet whatever entry is there.
 */
import { type ArrowLine, isArrow } from "../arrow.ts";
import { type Kind, num } from "../context.ts";
import { fonts, layout } from "../style.ts";
import { slug } from "../text.ts";
import type { Box, Rect, TextLine } from "../types.ts";
import { addWire, type WireSpec } from "../wires.ts";

const { headPad, barH, tickMin, axisH, tickTop, spanPad, valuePad, headingH } = layout.timeline;
const time = "(\\d+(?:\\.\\d+)?)";
const spanRe = new RegExp(
  `^(\\S+)\\s+${time}-${time}(?:\\s+(running|ready|waiting))?\\s*(?::\\s*(.*))?$`,
);
const valueRe = new RegExp(`^(\\S+)\\s+${time}-${time}\\s*=\\s*(.+)$`);
const eventRe = new RegExp(`^([^\\s@]+)\\s*@\\s*${time}\\s*(?::\\s*(.*))?$`);
const endRe = /^([^\s@]+)\s*@\s*(\d+(?:\.\d+)?)$/;

/** A lane's header: its bold label and optional icon. Only a timeline places lanes. */
export const laneKind: Kind = {
  options: ["icon"],
  build(id, spec, ctx) {
    return ctx.shape(id, { text: spec.lane, icon: spec.icon, inlineIcon: true }, "text");
  },
};

interface Entry {
  id: string;
  lane: number;
  from: number;
  to: number;
  kind: "span" | "value" | "event";
  label: string;
  state?: "ready" | "waiting";
  line: string;
}

export const timelineKind: Kind = {
  options: ["do", "scale", "step", "unit", "laneHeight"],
  build(id, spec, ctx) {
    const groups: Array<{ heading?: string; lanes: string[] }> = Array.isArray(spec.timeline)
      ? [{ lanes: spec.timeline.map(String) }]
      : Object.entries(ctx.object(spec.timeline, `${id}.timeline`) ?? {}).map(
          ([heading, lanes]) => ({
            heading,
            lanes: Array.isArray(lanes) ? lanes.map(String) : [],
          }),
        );
    const lanes = groups.flatMap((g) => g.lanes);
    const heads = lanes.map((lid) => ctx.named(lid, `timeline ${id}`, "text")?.box);
    const entries: Entry[] = [];
    const flows: Array<{
      line: string;
      a: [number, number];
      b: [number, number];
      arrow: ArrowLine;
    }> = [];
    const laneOf = (name: string, line: string) => ctx.indexOf(name, lanes, "lane", id, line);
    for (const item of Array.isArray(spec.do) ? spec.do : []) {
      const line = String(item);
      if (isArrow(line)) {
        const arrow = ctx.arrow(line, id);
        const hop = arrow?.hops[0];
        const ea = endRe.exec(hop?.from[0] ?? "");
        const eb = endRe.exec(hop?.to[0] ?? "");
        if (!arrow || !ea || !eb) {
          ctx.error("flow", `"${line}": a flow is "lane@time -> lane@time: label".`, [id]);
          continue;
        }
        const la = laneOf(ea[1] as string, line);
        const lb = laneOf(eb[1] as string, line);
        if (la >= 0 && lb >= 0)
          flows.push({ line, a: [la, Number(ea[2])], b: [lb, Number(eb[2])], arrow });
        continue;
      }
      const v = valueRe.exec(line);
      const s = v ? null : spanRe.exec(line);
      const e = v || s ? null : eventRe.exec(line);
      const m = v ?? s ?? e;
      if (!m) {
        ctx.error(
          "timeline",
          `"${line}" is no entry. Span "lane 0-3: label", value "lane 0-3 = text", event "lane @2: label", flow "a@3 -> b@3".`,
          [id],
        );
        continue;
      }
      const lane = laneOf(m[1] as string, line);
      if (lane < 0) continue;
      const from = Number(m[2]);
      const to = e ? from : Number(m[3]);
      const label = (v ? m[4] : s ? m[5] : m[3]) ?? "";
      if (!e && to <= from)
        ctx.error("timeline", `"${line}": the end must come after the start.`, [id]);
      const eid = ctx.register(`${lanes[lane]}-${slug(label || (e ? "event" : "span"))}`, "entry");
      const state = s?.[4] === "ready" || s?.[4] === "waiting" ? s[4] : undefined;
      const clash = entries.find(
        (x) => x.lane === lane && x.kind !== "event" && !e && x.from < to && from < x.to,
      );
      if (clash) {
        ctx.warn(
          "timeline-overlap",
          `"${line}" overlaps "${clash.line}" on the same lane; a lane holds one span at a time.`,
          [eid, clash.id],
        );
        continue;
      }
      entries.push({
        id: eid,
        lane,
        from,
        to,
        kind: v ? "value" : e ? "event" : "span",
        label,
        line,
        ...(state && { state }),
      });
    }

    const maxT = Math.max(
      1,
      ...entries.map((x) => x.to),
      ...flows.flatMap((f) => [f.a[1], f.b[1]]),
    );
    const scale = ctx.positive(spec, "scale", layout.timeline.width / maxT, id);
    const whole = entries.every((x) => Number.isInteger(x.from) && Number.isInteger(x.to));
    const step =
      ctx.positive(spec, "step", 0, id) || Math.max(whole ? 1 : 0, niceStep(tickMin / scale));
    const headW = Math.max(0, ...heads.map((b) => b?.w ?? 0)) + headPad;
    const laneH = (i: number) =>
      num(
        spec.laneHeight,
        entries.some((x) => x.lane === i && x.kind === "event")
          ? layout.timeline.eventLaneHeight
          : layout.timeline.laneHeight,
      );
    for (const x of entries) {
      if (x.kind === "event" || !x.label) continue;
      const need =
        ctx.ts.width(x.label, x.kind === "value" ? { ...fonts.edge, mono: true } : fonts.edge) +
        2 * (x.kind === "value" ? valuePad : spanPad);
      const have = (x.to - x.from) * scale;
      if (need > have)
        ctx.warn(
          "label-fit",
          `"${x.line}": the label needs ${Math.round(need)} units but the span is ${Math.round(have)}. Shorten it, or set "scale": ${Math.ceil(need / (x.to - x.from))}.`,
          [x.id],
        );
    }
    const laneY: number[] = [];
    let y = axisH;
    for (const g of groups) {
      if (g.heading) y += headingH;
      for (const lid of g.lanes) {
        laneY[lanes.indexOf(lid)] = y;
        y += laneH(lanes.indexOf(lid));
      }
    }
    const w = headW + maxT * scale + 24;
    const h = y;
    const box: Box = {
      w,
      h,
      ids: [id, ...lanes],
      place(scene, ox, oy) {
        const tx = (t: number) => ox + headW + t * scale;
        let gy = oy + axisH;
        for (const g of groups) {
          if (g.heading) {
            const hid = ctx.register(slug(g.heading), "heading");
            scene.texts.push({
              text: g.heading,
              x: ox,
              y: gy + headingH / 2,
              ...fonts.tab,
              start: true,
              muted: true,
            });
            scene.groups[hid] = g.lanes;
            gy += headingH;
          }
          gy += g.lanes.reduce((s, lid) => s + laneH(lanes.indexOf(lid)), 0);
        }
        const ticks: TextLine[] = [];
        for (let t = 0; t <= maxT + 1e-9; t += step) {
          const unit =
            t + step > maxT + 1e-9 && typeof spec.unit === "string" ? ` ${spec.unit}` : "";
          ticks.push({
            text: `${round(t)}${unit}`,
            x: tx(t),
            y: oy + 10,
            ...fonts.tick,
            muted: true,
          });
          scene.decos.push({ cls: "tick", d: `M${tx(t)} ${oy + tickTop}V${oy + y}` });
        }
        scene.texts.push(...ticks);
        lanes.forEach((lid, i) => {
          const ly = oy + (laneY[i] as number);
          const lh = laneH(i);
          heads[i]?.place(scene, ox, ly + lh / 2 - (heads[i]?.h ?? 0) / 2);
          scene.decos.push({ cls: "rule", d: `M${ox} ${ly + lh}H${tx(maxT)}` });
          if (
            entries.every((x) => x.lane !== i || x.kind === "event") &&
            entries.some((x) => x.lane === i)
          )
            scene.decos.push({ cls: "rule", d: `M${tx(0)} ${ly + lh / 2 + 8}H${tx(maxT)}` });
          scene.groups[lid] = entries.filter((x) => x.lane === i).map((x) => x.id);
        });
        for (const x of entries) {
          const ly = oy + (laneY[x.lane] as number);
          const lh = laneH(x.lane);
          const opts = ctx.options(x.id);
          const style = ctx.style(opts, x.id);
          const label = (at: Omit<TextLine, "text" | "size" | "weight">) =>
            x.label ? [{ text: x.label, ...fonts.edge, ...at }] : [];
          if (x.kind === "event") {
            const c = { x: tx(x.from), y: ly + lh / 2 + 8 };
            // The label goes on the side no flow comes from.
            const fromAbove = flows.some(
              (f) =>
                (f.b[0] === x.lane && f.b[1] === x.from && f.a[0] < x.lane) ||
                (f.a[0] === x.lane && f.a[1] === x.from && f.b[0] < x.lane),
            );
            const side = (opts.labelSide as string) ?? (fromAbove ? "bottom" : "top");
            const rect = { x: c.x - 4.5, y: c.y - 4.5, w: 9, h: 9 };
            const lines = label({ x: c.x, y: side === "bottom" ? c.y + 16 : c.y - 16 });
            scene.shapes.push({ id: x.id, kind: "event", rect, lines, ...style });
            continue;
          }
          const y = ly + lh / 2 - barH / 2 + (lh > layout.timeline.laneHeight ? 8 : 0);
          const rect = { x: tx(x.from), y, w: (x.to - x.from) * scale, h: barH };
          const mono = x.kind === "value";
          const lines = label({
            x: rect.x + (mono ? valuePad : spanPad),
            y: y + barH / 2,
            mono,
            start: true,
          });
          const look = x.state && { look: x.state };
          scene.shapes.push({
            id: x.id,
            kind: mono ? "value" : "span",
            rect,
            lines,
            ...style,
            ...look,
          });
        }
        const flowIds: string[] = [];
        for (const f of flows) {
          // At a boundary, a flow leaves the entry that ends there and enters the one that starts.
          const at = (lane: number, t: number, edge: "from" | "to") =>
            entries.find((x) => x.lane === lane && x[edge] === t) ??
            entries.find((x) => x.lane === lane && x.from <= t && t <= x.to);
          const ea = at(f.a[0], f.a[1], "to");
          const eb = at(f.b[0], f.b[1], "from");
          if (!ea || !eb) {
            ctx.error(
              "flow",
              `"${f.line}": no span, value, or event at ${!ea ? `${lanes[f.a[0]]}@${f.a[1]}` : `${lanes[f.b[0]]}@${f.b[1]}`}. A flow starts and ends at a moment inside an entry.`,
              [id],
            );
            continue;
          }
          const ra = scene.shapes.find((s) => s.id === ea.id)?.rect as Rect;
          const rb = scene.shapes.find((s) => s.id === eb.id)?.rect as Rect;
          const down = f.b[0] > f.a[0];
          const p = { x: tx(f.a[1]), y: down ? ra.y + ra.h : ra.y };
          const q = { x: tx(f.b[1]), y: down ? rb.y : rb.y + rb.h };
          const fid = ctx.register(`${ea.id}->${eb.id}`, "flow");
          flowIds.push(fid);
          const set = ctx.wireOptions(fid);
          const { head, tail, dashed, label } = f.arrow;
          const spec: WireSpec = {
            id: fid,
            points: [p, q],
            ends: [ea.id, eb.id],
            ...(head && { head }),
            ...(tail && { tail }),
            dashed: dashed || set.dashed,
            label: set.label ?? label,
            ...set.style,
          };
          // The label sits right of the flow's middle.
          addWire(scene, ctx.ts, spec, (w, h) => ({
            x: (p.x + q.x) / 2 + 6,
            y: (p.y + q.y) / 2 - h / 2,
            w,
            h,
          }));
        }
        scene.groups[id] = [...lanes, ...entries.map((x) => x.id), ...flowIds];
      },
    };
    return box;
  },
};

function niceStep(min: number): number {
  const p = 10 ** Math.floor(Math.log10(min));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= min) return m * p;
  return 10 * p;
}

const round = (t: number) => Math.round(t * 1000) / 1000;
