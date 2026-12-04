/**
 * Timelines from the diagram primitives: lane headers in a column, an axis beside them, and
 * spans, values, and events placed at their times, with flows between them as edges.
 */
import {
  type Edge,
  type Element,
  type Grid,
  type Node,
  type NodeOptions,
  type Point,
  type Side,
  type SpanState,
  slug,
  xy,
} from "./elements.ts";
import { timelineSpacing as spacing } from "./metrics.ts";
import type { Scene } from "./scene.ts";
import type { CallCheck } from "./signature.ts";

/** What every entry of a timeline takes, as every drawn element does. */
type EntryOptions = Pick<NodeOptions, "id" | "role" | "category" | "stepOnly">;

/** Lanes under a heading, such as the requests apart from the cores that run them. */
export interface TimelineGroup {
  group: string;
  lanes: Node[];
}

/** A lane of a timeline, or a group of lanes under a heading. */
export type TimelineLane = Node | TimelineGroup;

/**
 * A stretch of time on a lane: work, readiness, or waiting. Its id is its lane's and its label's,
 * such as `worker-1-parse`, or its lane's and `span` without a label.
 */
export interface TimelineSpan extends EntryOptions {
  on: Node;
  from: number;
  to: number;
  label?: string;
  /** Default: running, a solid bar. Ready is a dotted outline, waiting a hatched bar. */
  state?: SpanState;
}

/** A value a lane holds from one time to another. Its id is its lane's and its value's. */
export interface TimelineValue extends EntryOptions {
  on: Node;
  from: number;
  to: number;
  value: string;
}

/** A moment on a lane: a dot with its label beside it. Its id is its lane's and its label's. */
export interface TimelineEvent extends EntryOptions {
  on: Node;
  at: number;
  label: string;
  /** The side of the dot where the label sits. Default: top. */
  labelSide?: Side;
}

/** An entry that sits on a lane, which a flow can start or end at. */
export type TimelineLaneEntry = TimelineSpan | TimelineValue | TimelineEvent;

/**
 * An arrow from one lane's entry to another's: it leaves a span at its end and enters a span at
 * its start, a value at the other end's time, and an event at its dot.
 */
export interface TimelineFlow extends EntryOptions {
  from: TimelineLaneEntry;
  to: TimelineLaneEntry;
  label?: string;
  dashed?: boolean;
}

/** One entry of a timeline's list. */
export type TimelineEntry = TimelineLaneEntry | TimelineFlow;

/** Options of a timeline. */
export interface TimelineOptions {
  id?: string;
  /** Units per unit of time. Default: the plot is 600 units wide. */
  scale?: number;
  /** Time between ticks. Default: a round step at least 44 units apart. */
  step?: number;
  /** The unit after the last tick's time, such as `"ms"`. */
  unit?: string;
  /** Each lane's height. Default: 56, or 64 for a lane that holds events. */
  laneHeight?: number;
}

/** An entry on a lane, with its node once it is drawn. */
interface Placed {
  entry: TimelineLaneEntry;
  node: Node;
  lane: Node;
}

/**
 * Draw a timeline into the scene and return the row that holds it. `name` is its id without an
 * `id`, such as `timeline-1`. `call` checked the arguments and reports about the row.
 */
export function timeline(
  scene: Scene,
  call: CallCheck,
  lanes: TimelineLane[],
  entries: TimelineEntry[],
  options: TimelineOptions,
  name: string,
): Grid {
  const report = (path: string, about: Array<Element | Edge>, message: () => string) =>
    scene.report("INVALID_ARGUMENT", about, () => `timeline ${row.id}: ${message()}`, path);
  const flat = lanes.flatMap((item) => ("group" in item ? item.lanes : [item]));
  const onLane = entries.filter((e): e is TimelineLaneEntry => "on" in e);
  const flows = entries.filter((e): e is TimelineFlow => !("on" in e));
  const timed = onLane.filter((e) => {
    if ("at" in e || e.from < e.to) return true;
    const path = call.pathOf(e);
    report(
      `${path}.to`,
      [e.on],
      () => `${path} ends at ${e.to}, which is not after its start ${e.from}. It is left out.`,
    );
    return false;
  });
  const kept = withoutOverlaps(scene, call, timed, () => row.id);

  const latest = Math.max(0, ...kept.map((e) => ("at" in e ? e.at : e.to)));
  const whole = kept.every((e) =>
    ("at" in e ? [e.at] : [e.from, e.to]).every((t) => Number.isInteger(t)),
  );
  const least = spacing.tickGap / (options.scale ?? spacing.width / latest);
  const endFor = (step: number) => Math.max(step, Math.ceil(latest / step - 1e-9) * step);
  const tickGap = (step: number) => step * (options.scale ?? spacing.width / endFor(step));
  let step = niceStep(whole ? Math.max(1, least) : least);
  const given = options.step;
  if (given !== undefined && tickGap(given) < spacing.tickGap / 2)
    call.ignore(
      "step",
      given,
      () =>
        `step is ${given}, which puts ticks ${number(tickGap(given))} units apart, closer than ${spacing.tickGap / 2}. Raise it, or raise scale.`,
    );
  else if (given !== undefined) step = given;
  const end = endFor(step);
  const scale = options.scale ?? spacing.width / end;

  const holdsEvents = new Set(kept.filter((e) => "at" in e).map((e) => e.on));
  const laneHeight = (lane: Node) =>
    options.laneHeight ?? (holdsEvents.has(lane) ? spacing.eventLane : spacing.lane);
  const space = scene.addNode(
    "space",
    "",
    { width: 0, height: spacing.axisBand },
    { passive: true },
  );
  const column: Node[] = [space];
  const headings: Array<[Node, Node[]]> = [];
  const rules: number[] = [];
  const baselines: number[] = [];
  const holdsBars = new Set(kept.filter((e) => !("at" in e)).map((e) => e.on));
  let y = spacing.axisBand;
  const addLane = (lane: Node) => {
    const height = laneHeight(lane);
    lane.options.height = height;
    column.push(lane);
    if (holdsEvents.has(lane) && !holdsBars.has(lane)) baselines.push(y + height / 2);
    y += height;
    rules.push(y);
  };
  for (const item of lanes) {
    if (!("group" in item)) {
      addLane(item);
      continue;
    }
    const heading = scene.addNode("heading", item.group, { height: spacing.heading });
    headings.push([heading, item.lanes]);
    column.push(heading);
    y += spacing.heading;
    for (const lane of item.lanes) addLane(lane);
  }
  const headers = scene.addGrid(
    "column",
    column.map((n) => [n]),
    { gap: [0, 0], align: ["start", "center"] },
  );
  const ticks = Array.from({ length: Math.round(end / step) + 1 }, (_, i) => {
    const t = i * step;
    const label = number(t);
    return { x: t * scale, label: t === end && options.unit ? `${label} ${options.unit}` : label };
  });
  const axis = scene.addNode(
    "axis",
    "",
    { width: end * scale, height: y },
    { passive: true, axis: { headers, ticks, rules, baselines } },
  );
  const row = scene.addGrid(
    "row",
    [[headers, axis]],
    { gap: [spacing.headerGap, 0], align: "start", ...(options.id ? { id: options.id } : {}) },
    name,
  );
  scene.nameAfter(headers, row, "-lanes");
  scene.nameAfter(axis, row, "-axis");
  scene.nameAfter(space, row, "-space");

  const at = (t: number, lane: Node): Point => xy(axis.topLeft.offset(t * scale, 0), lane.center);
  const placed = new Map<TimelineLaneEntry, Placed>();
  for (const entry of kept) {
    const own = common(entry);
    const lane = entry.on;
    let node: Node;
    if ("at" in entry) {
      node = scene.addNode("event", entry.label, {
        ...own,
        labelSide: entry.labelSide ?? "top",
      });
      scene.nameAfter(node, lane, `-${slug(entry.label)}`);
      scene.own(node, { kind: "at", at: at(entry.at, lane), anchor: "center" });
    } else {
      const size = { width: (entry.to - entry.from) * scale, height: spacing.bar };
      if ("value" in entry) {
        node = scene.addNode("value", entry.value, { ...own, ...size, mono: true });
        scene.nameAfter(node, lane, `-${slug(entry.value)}`);
      } else {
        const state = entry.state ?? "running";
        node = scene.addNode("span", entry.label ?? "", { ...own, ...size }, { state });
        scene.nameAfter(node, lane, `-${entry.label ? slug(entry.label) : "span"}`);
      }
      scene.own(node, { kind: "at", at: at(entry.from, lane), anchor: "left" });
    }
    placed.set(entry, { entry, node, lane });
  }

  const edges: Edge[] = [];
  const laneIndex = new Map(flat.map((lane, i) => [lane, i]));
  for (const flow of flows) {
    const path = call.pathOf(flow);
    const ends = (["from", "to"] as const).map((key) => {
      const entry = call.copyOf(flow[key]) as TimelineLaneEntry | undefined;
      const found = entry && placed.get(entry);
      if (!found)
        report(
          `${path}.${key}`,
          [row],
          () =>
            `${path}.${key} is not a span, value, or event of this timeline's list that is drawn. The flow is left out.`,
        );
      return found;
    });
    const [a, b] = ends;
    if (!a || !b) continue;
    if (a.lane === b.lane) {
      report(
        path,
        [a.node, b.node],
        () =>
          `${path} joins ${a.node.id} and ${b.node.id} on one lane, ${a.lane.id}. A flow joins two lanes. It is left out.`,
      );
      continue;
    }
    const down = (laneIndex.get(b.lane) ?? 0) > (laneIndex.get(a.lane) ?? 0);
    const [ta, tb] = flowTimes(a.entry, b.entry);
    const edge = scene.addEdge(
      portAt(a, down ? "bottom" : "top", ta),
      portAt(b, down ? "top" : "bottom", tb),
      {
        ...common(flow),
        ...(flow.label ? { label: flow.label } : {}),
        ...(flow.dashed ? { dashed: true } : {}),
      },
    );
    edges.push(edge);
  }

  const nodesOn = (lane: Node) => [...placed.values()].filter((p) => p.lane === lane);
  for (const lane of flat) {
    const own = nodesOn(lane).map((p) => p.node);
    if (own.length) scene.addGroup(lane, own);
  }
  for (const [heading, members] of headings) scene.addGroup(heading, members);
  scene.addGroup(row, [
    ...headings.map(([heading]) => heading),
    ...flat,
    ...[...placed.values()].map((p) => p.node),
    ...edges,
  ]);
  call.done([row]);
  return row;
}

/**
 * The entries that overlap no earlier entry on their lane. An event overlaps nothing; a span or a
 * value that starts before the last one on its lane ends is reported and left out.
 */
function withoutOverlaps(
  scene: Scene,
  call: CallCheck,
  entries: TimelineLaneEntry[],
  name: () => string,
): TimelineLaneEntry[] {
  const ends = new Map<Node, Array<TimelineSpan | TimelineValue>>();
  return entries.filter((e) => {
    if ("at" in e) return true;
    const before = ends.get(e.on) ?? [];
    const clash = before.find((o) => e.from < o.to && o.from < e.to);
    if (clash) {
      const path = call.pathOf(e);
      scene.report(
        "TIMELINE_OVERLAP",
        [e.on],
        () =>
          `timeline ${name()}: ${path}, ${e.from} to ${e.to}, overlaps ${call.pathOf(clash)}, ${clash.from} to ${clash.to}, on ${e.on.id}. A lane holds one span or value at a time; move one to another lane. It is left out.`,
        path,
      );
      return false;
    }
    ends.set(e.on, [...before, e]);
    return true;
  });
}

/**
 * The times at which a flow leaves `a` and enters `b`: a span's end and a span's start, an event's
 * time, and for a value the other end's time within it.
 */
function flowTimes(a: TimelineLaneEntry, b: TimelineLaneEntry): [number, number] {
  const own = (e: TimelineLaneEntry, leaving: boolean) =>
    "at" in e ? e.at : "value" in e ? undefined : leaving ? e.to : e.from;
  const within = (e: TimelineLaneEntry, t: number) =>
    "at" in e ? e.at : Math.min(e.to, Math.max(e.from, t));
  const ta = own(a, true);
  const tb = own(b, false);
  if (ta !== undefined && tb !== undefined) return [ta, tb];
  if (ta !== undefined) return [ta, within(b, ta)];
  if (tb !== undefined) return [within(a, tb), tb];
  const fallback = "at" in a ? a.at : a.to;
  return [fallback, within(b, fallback)];
}

/** The point on an entry's top or bottom side at time `t`; an event's dot at its middle. */
function portAt(p: Placed, side: Side, t: number): Point {
  if ("at" in p.entry) return p.node.port(side, 0.5);
  const { from, to } = p.entry;
  return p.node.port(side, (t - from) / (to - from));
}

/** The smallest step of 1, 2, or 5 times a power of ten that is at least `least`. */
function niceStep(least: number): number {
  if (!Number.isFinite(least) || least <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(least));
  const step = [1, 2, 5, 10].map((f) => f * power).find((s) => s >= least - 1e-9) ?? 10 * power;
  return Number(step.toPrecision(6));
}

/** A tick's time as text, without rounding noise such as `0.30000000000000004`. */
function number(t: number): string {
  return String(Number(t.toFixed(6)));
}

/** The options every entry shares with drawn elements, without those it leaves unset. */
function common(entry: TimelineEntry): EntryOptions {
  const { id, role, category, stepOnly } = entry;
  return {
    ...(id !== undefined ? { id } : {}),
    ...(role !== undefined ? { role } : {}),
    ...(category !== undefined ? { category } : {}),
    ...(stepOnly ? { stepOnly } : {}),
  };
}
