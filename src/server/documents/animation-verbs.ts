/**
 * What each call of an animation's script does: it reads its arguments, and changes the stage of
 * the recorder. Calls that move or change something take a list of targets.
 */
import { fonts } from "../../diagram-next/style.ts";
import { boundsOf, sample, type Vec } from "../../figure/curve.ts";
import { type End, recordingLimits, type Tone } from "../../figure/recording.ts";
import {
  type Arguments,
  asText,
  color,
  colorOrPlain,
  count,
  ease,
  flag,
  id,
  index,
  type Kind,
  kind,
  label,
  lineEnd,
  type Placement,
  placementOf,
  placing,
  type Read,
  ScriptError,
  type Start,
  seconds,
  share,
  sides,
  size,
  start,
  target,
  targets,
  units,
} from "./animation-arguments.ts";
import { coordinate, readPath } from "./animation-path.ts";
import {
  type AddOptions,
  type AnimationRecorder,
  coordinates,
  type Motion,
  oneLine,
  rounded,
  type Thing,
} from "./animation-recorder.ts";

/** Does one call and returns what the script gets, as plain data. */
type Verb = (stage: AnimationRecorder, args: Arguments) => unknown;

/** Does the call that `args` belong to. */
export function callVerb(stage: AnimationRecorder, args: Arguments): unknown {
  stage.countCall();
  const verb = Object.hasOwn(verbs, args.name) ? verbs[args.name] : undefined;
  if (!verb) throw new ScriptError(`There is no call "${args.name}".`);
  return verb(stage, args);
}

const timing = { start, duration: seconds };
const motion = { ...timing, bend: units, ease };
/** What a call that adds something takes. */
const adding = { ...placing, in: target, id, tone: color, start };
const NO_NUDGE =
  "A new thing goes `above`, `below`, `leftOf`, or `rightOf` another, with a `gap`, or `on` it.";
const notAdding = { dx: NO_NUDGE, dy: NO_NUDGE };

/** What a script gets for a thing on the stage. */
const returned = ({ id }: Thing) => ({ thing: id });
const plainPoint = ({ x, y }: Vec) => ({ x, y });
const idsOf = (things: readonly Thing[]) => things.map(({ id }) => id);

/** Reads the options at `index` of a call that adds something, with `more` of its own. */
function addOptions<Kinds extends Record<string, Kind<unknown>>>(
  args: Arguments,
  at: number,
  more: Kinds,
): AddOptions & Read<Kinds> {
  const options = args.options(at, { ...adding, ...more }, notAdding) as Read<typeof adding> &
    Read<Kinds>;
  return { ...options, place: placementOf(args.name, options) };
}

/** When something moves: asked for once, as soon as the first thing does. */
function moving(
  stage: AnimationRecorder,
  { start, duration = 0.7, bend = 0, ease = "power2.inOut" }: Read<typeof motion>,
): () => Motion {
  let how: Motion | undefined;
  return () => {
    how ??= { at: stage.schedule(start, duration), duration, bend, ease };
    return how;
  };
}
/** The same for a change that may turn out to change nothing. */
function changing(stage: AnimationRecorder, { start, duration = 0.35 }: Read<typeof timing>) {
  return moving(stage, { ...(start && { start }), duration });
}

const labeled =
  (what: "box" | "token" | "text"): Verb =>
  (stage, args) =>
    returned(
      stage.labeled(what, args.get(0, "a label", label), addOptions(args, 1, { size: sides })),
    );

const container =
  (what: "row" | "column" | "grid"): Verb =>
  (stage, args) => {
    const things = args.has(0) ? stage.findAll(args.get(0, "what is in it", targets)) : [];
    const {
      columns,
      spacing = 8,
      slots,
      title,
      frame,
      ...options
    } = addOptions(args, 1, {
      title: label,
      slots: count,
      frame: flag,
      spacing: size,
      ...(what === "grid" && { columns: count }),
    } as {
      title: Kind<string>;
      slots: Kind<number>;
      frame: Kind<boolean>;
      spacing: Kind<number>;
      columns: Kind<number>;
    });
    if (what === "grid" && !columns)
      throw new ScriptError("grid() needs `columns`: a whole number from 1 to 100.");
    if (options.place && "in" in options.place)
      throw new ScriptError(
        "A container cannot go into another. Use one grid() for both directions.",
      );
    const spec = {
      kind: what,
      columns: columns ?? 1,
      spacing,
      ...(slots && { slots }),
      hasTitle: Boolean(title),
      hasOutline: frame === true,
    };
    return returned(stage.addContainer(things, spec, title, options));
  };

const fade =
  (opacity: 0 | 1): Verb =>
  (stage, args) => {
    const things = stage.findAll(args.get(0, "what to change", targets));
    const { start, duration = 0.35 } = args.options(1, timing);
    const at = stage.schedule(start, duration);
    stage.change({ ids: idsOf(things), at, for: duration, opacity });
    if (opacity) return;
    const how = { at, duration, bend: 0, ease: "power2.inOut" as const };
    for (const thing of things) if (thing.isTaken) stage.leave(thing, () => how);
  };

const effect =
  (name: "pulse" | "shake", duration: number): Verb =>
  (stage, args) => {
    const things = stage.findAll(args.get(0, "what to change", targets));
    const at = stage.schedule(args.options(1, { start }).start, duration);
    // It leaves nothing behind, so there is nothing to see before the steps.
    if (stage.step) stage.change({ ids: idsOf(things), at, for: duration, effect: name });
  };

/** Whether the first argument gives each target a value of its own, as `{ a: "1", b: "2" }`. */
const isMap = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) && !("thing" in value);

/** Reads `(targets, value, options)` or `({ target: value }, options)`. */
function values<T, Kinds extends Record<string, Kind<unknown>>>(
  stage: AnimationRecorder,
  args: Arguments,
  what: string,
  value: Kind<T>,
  kinds: Kinds,
): { pairs: [Thing[], T][]; options: Read<Kinds> } {
  const first = args.at(0);
  if (!isMap(first)) {
    const things = stage.findAll(args.get(0, "what to change", targets));
    return { pairs: [[things, args.get(1, what, value)]], options: args.options(2, kinds) };
  }
  const pairs = Object.entries(first).map(([key, one]): [Thing[], T] => {
    const read = value.read(one);
    if (read === undefined)
      throw new ScriptError(`${args.name}() needs ${what} for "${key}": ${value.wants}.`);
    return [stage.findAll(targets.read(key) ?? []), read];
  });
  return { pairs, options: args.options(1, kinds) };
}

const verbs: Record<string, Verb> = {
  step: (stage, args) => stage.beginStep(args.get(0, "its text", label)),
  endStep: (stage) => stage.endStep(),
  option: (stage, args) => {
    const name = args.get(0, "a name", label);
    const list = kind(`an array of 1 to ${recordingLimits.values} values`, (value) => {
      const values = Array.isArray(value) ? value.map(label.read) : [];
      const isList = values.length > 0 && values.length <= recordingLimits.values;
      return isList && values.every((one) => one !== undefined) ? (values as string[]) : undefined;
    });
    return stage.option(name, args.get(1, "its choices", list));
  },

  center: (stage, args) => plainPoint(stage.center(stage.one(args.get(0, "a thing", target)))),
  along: (stage, args) => {
    const { points } = stage.way(args.get(0, "an edge", target));
    const at = args.has(1) ? args.get(1, "how far along", share) : 0.5;
    return plainPoint(sample(points, 24)[Math.round(24 * at)] as Vec);
  },

  box: labeled("box"),
  token: labeled("token"),
  text: labeled("text"),
  icon: (stage, args) => {
    const name = args.get(0, "a name", label);
    if (!stage.stage.icons.has(name))
      throw new ScriptError(`icon("${name}") needs a Lucide name, written as text in the call.`);
    const { size = [28, 28], place, id, ...rest } = addOptions(args, 1, { size: sides });
    const [w, h] = size;
    const naming = stage.naming("icon", id);
    const item = (at: Vec) => ({ kind: "icon", icon: name, ...at, w, h }) as const;
    return returned(stage.addPlaced({ w, h }, place, item, naming, rest));
  },
  dot: (stage, args) => {
    const { size: w = 34, place, id, ...rest } = addOptions(args, 0, { size });
    const naming = stage.naming("dot", id);
    const item = (at: Vec) => ({ kind: "dot", ...at, w, h: w }) as const;
    return returned(stage.addPlaced({ w, h: w }, place, item, naming, rest));
  },
  row: container("row"),
  column: container("column"),
  grid: container("grid"),
  shape: (stage, args) => {
    const d = args.get(0, "an SVG path", kind("a text", asText));
    const path = readPath(d.slice(0, 20_000));
    if (!path)
      throw new ScriptError(
        `shape() needs an SVG path, such as "M100 80 L200 80", not "${d.slice(0, 60)}".`,
      );
    const kinds = { start, duration: seconds, id, tone: color, fill: flag, dashed: flag };
    const { duration = 0.7, fill, dashed, ...rest } = args.options(1, kinds);
    const own = rest.id ?? stage.lineId("shape");
    if (stage.isKnown(own))
      throw new ScriptError(
        `There is already something with the id "${own}". Give this shape another.`,
      );
    const { x1, y1, x2, y2 } = boundsOf(path.points);
    const center = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
    const item = {
      kind: "shape",
      d: path.data,
      ...(fill && { fill }),
      ...(dashed && { dashed }),
      ...coordinates(center),
      w: coordinate(x2 - x1),
      h: coordinate(y2 - y1),
    } as const;
    const place = { center, w: x2 - x1, h: y2 - y1 };
    const thing = stage.addItem(item, place, { name: own, own }, rest, !!dashed);
    if (!dashed) drawItself(stage, thing, rest.start, duration, duration);
    return returned(thing);
  },

  send: (stage, args) => {
    if (!stage.step) throw new ScriptError("send() goes inside step(text, () => { ... }).");
    const isList = Array.isArray(args.at(0));
    const routes = isList ? args.get(0, "edges", targets) : [args.get(0, "an edge", target)];
    const text = args.has(1) ? args.get(1, "a label", label) : "";
    const kinds = { ...timing, tone: color, id, dx: units, dy: units, stop: share };
    const { start, duration = 0.9, ...options } = args.options(2, kinds);
    const at = stage.schedule(start, Math.max(0.2, duration + 0.1));
    const sent = routes.map((route) =>
      returned(message(stage, route, text, at, duration, options)),
    );
    return isList ? sent : sent[0];
  },
  move: (stage, args) => {
    const names = args.get(0, "what to move", targets);
    const to = args.at(1);
    if (typeof to !== "object" || to === null || Array.isArray(to) || "thing" in to) {
      const written = typeof to === "string" ? `{ on: "${to}" }` : "{ at: [x, y] }";
      throw new ScriptError(
        `move() needs a place, such as \`{ below: "a" }\` or \`${written}\`, not only ${JSON.stringify(to) ?? "a thing"}.`,
      );
    }
    const kinds = { ...placing, ...motion, dx: units, dy: units };
    const { dx, dy, ...options } = args.options(1, kinds, {
      in: "To move a thing into a container, use put(thing, container).",
    });
    const place = placementOf("move", options);
    const nudge = dx !== undefined || dy !== undefined ? { x: dx ?? 0, y: dy ?? 0 } : undefined;
    if (place && nudge)
      throw new ScriptError(
        "move() takes a place, or `dx` and `dy` from where the thing is, not both. A `gap` sets the distance.",
      );
    if (!place && !nudge)
      throw new ScriptError(
        "move() needs a place: above, below, leftOf, rightOf, on, or at; or `dx` and `dy`.",
      );
    const things = names.flatMap((name) => stage.find(name));
    stage.move(things, (place ?? { nudge }) as Placement, moving(stage, options));
  },
  put: (stage, args) => {
    const things = args.get(0, "what to put", targets).flatMap((name) => stage.find(name));
    const into = stage.container(args.get(1, "a container", target));
    // The index may be left out before the options.
    const hasIndex = typeof args.at(2) !== "object";
    const place = hasIndex && args.has(2) ? args.get(2, "an index", index) : undefined;
    const options = args.options(hasIndex ? 3 : 2, motion);
    const [first] = things;
    const isNew = first?.unplaced && first.unplaced.step === stage.step && stage.step;
    const how = isNew && !options.start ? () => stage.showing(first) : moving(stage, options);
    stage.put(things, into, place, how);
  },
  take: (stage, args) => {
    const from = stage.container(args.get(0, "a container", target));
    const free = (from.holds?.things ?? []).filter(({ isTaken }) => !isTaken);
    const thing = args.has(1) ? free[args.get(1, "an index", index)] : free.at(-1);
    if (!thing) return null;
    thing.isTaken = true;
    return returned(thing);
  },
  swap: (stage, args) => {
    const [a, b] = [
      stage.one(args.get(0, "a thing", target)),
      stage.one(args.get(1, "another", target)),
    ];
    const [p, q] = [stage.center(a), stage.center(b)];
    const { bend = Math.hypot(q.x - p.x, q.y - p.y) / 4, ...options } = args.options(2, motion);
    if (a !== b) stage.swap(a, b, moving(stage, { duration: 0.9, bend, ...options }));
  },
  replace: (stage, args) => {
    const [old, fresh] = [
      stage.one(args.get(0, "the old thing", target)),
      stage.one(args.get(1, "the new one", target)),
    ];
    const options = args.options(2, motion);
    if (old === fresh) return;
    const isNew = fresh.unplaced && fresh.unplaced.step === stage.step && stage.step;
    const how = isNew ? () => stage.showing(fresh) : moving(stage, options);
    stage.replace(old, fresh, how);
    const { at, duration } = how();
    stage.change({ ids: idsOf(stage.findAll([old.id])), at, for: duration, opacity: 0 });
  },

  connect: (stage, args) => {
    const [from, to] = [args.get(0, "where from", lineEnd), args.get(1, "where to", lineEnd)];
    const kinds = {
      ...timing,
      id,
      tone: color,
      label,
      dashed: flag,
      head: flag,
      stop: share,
      bend: units,
    };
    const options = args.options(2, kinds);
    const { duration = 0.7, label: text, dashed, head = true, stop, bend = 0, ...rest } = options;
    const isNamed = [args.at(0), args.at(1)].every((end) => typeof end === "string");
    const own = rest.id ?? (isNamed ? `${from}->${to}` : stage.lineId("line"));
    if (stage.isKnown(own))
      throw new ScriptError(`There is already a line "${own}". Give this one another id.`);
    const [first, last] = [from, to].map(
      (end): End => (typeof end === "string" ? stage.one(end).id : [end.x, end.y]),
    ) as [End, End];
    const item = {
      kind: "line",
      from: first,
      to: last,
      head,
      bend,
      ...(text && { label: oneLine(text) }),
      ...(dashed && { dashed }),
      ...(stop !== undefined && { stop }),
    } as const;
    const font = { family: fonts.sans, ...fonts.edge };
    const none = {
      center: { x: 0, y: 0 },
      w: 0,
      h: 0,
      ...(text && { label: { text: oneLine(text), font } }),
    };
    const thing = stage.addItem(item, none, { name: own, own }, rest, false);
    // Its label fades in from the middle of the time.
    const length = text ? Math.max(duration, duration / 2 + 0.3) : duration;
    drawItself(stage, thing, rest.start, duration, length);
    return returned(thing);
  },
  cut: (stage, args) => {
    const isList = Array.isArray(args.at(0));
    const routes = isList ? args.get(0, "lines", targets) : [args.get(0, "a line", target)];
    const kinds = { start, at: share, id, tone: color };
    const { at = 0.5, id: name, tone = "error", start: when } = args.options(1, kinds);
    const crosses = routes.map((route, i) => {
      const { on, isBack } = stage.way(route);
      const item = { kind: "cross", on, at: isBack ? 1 - at : at } as const;
      const cuts = typeof on === "string" ? { cuts: on } : {};
      const none = { center: { x: 0, y: 0 }, w: 0, h: 0, ...cuts };
      const from: Start | undefined = i ? { from: "<", by: 0 } : when;
      const naming = stage.naming("cut", name ?? `cut-${route}`);
      return returned(stage.addItem(item, none, naming, { tone, ...(from && { start: from }) }));
    });
    return isList ? crosses : crosses[0];
  },

  show: fade(1),
  hide: fade(0),
  pulse: effect("pulse", 0.5),
  shake: effect("shake", 0.42),
  tone: (stage, args) => {
    const { pairs, options } = values(stage, args, "a color", colorOrPlain, timing);
    const { start, duration = 0.35 } = options;
    const at = stage.schedule(start, duration);
    for (const [things, name] of pairs) stage.tone(things, name, at, duration);
  },
  spotlight: (stage, args) => {
    const things = args.has(0) ? stage.findAll(args.get(0, "what to light up", targets)) : [];
    const name: Tone = args.has(1) ? args.get(1, "a color", color) : "accent";
    const { start, duration = 0.35 } = args.options(2, timing);
    stage.spotlight(things, name, stage.schedule(start, duration), duration);
  },
  set: (stage, args) => {
    const kinds = { ...timing, tone: colorOrPlain };
    // What a container holds keeps its text when the container gets another title.
    const { pairs, options } = values(stage, args, "a text", label, kinds);
    const how = changing(stage, options);
    for (const [things, text] of pairs) {
      const inside = new Set(things.flatMap(({ holds }) => holds?.things ?? []));
      const own = things.filter((thing) => !inside.has(thing));
      for (const thing of own) stage.relabel(thing, text, how);
      if (options.tone) stage.tone(own, options.tone, how().at, how().duration);
    }
  },
  focus: (stage, args) => {
    const lit = args.has(0) ? stage.findAll(args.get(0, "what to show", targets)) : undefined;
    const { start, duration = 0.35 } = args.options(1, timing);
    const { ids, dim } = stage.focused(lit);
    stage.change({ ids, dim, at: stage.schedule(start, duration), for: duration });
  },
};

/** Sends one token along `route`, from `at` within the step. */
function message(
  stage: AnimationRecorder,
  route: string,
  text: string,
  at: number,
  duration: number,
  {
    tone,
    id,
    dx = 0,
    dy = 0,
    stop,
  }: { tone?: Tone; id?: string; dx?: number; dy?: number; stop?: number },
): Thing {
  const way = stage.way(route);
  const points = sample(way.points, 96).map(({ x, y }) => ({ x: x + dx, y: y + dy }));
  const look = { place: { at: points[0] as Vec }, ...(tone && { tone }), ...(id && { id }) };
  const thing = stage.labeled("token", text, look, false);
  thing.isMessage = true;
  const count =
    stop === undefined ? stopBefore(stage, way.to, points, thing) : Math.round(96 * stop) + 1;
  const shown = points.slice(0, Math.max(2, count));
  const ids = [thing.id];
  stage.change({ ids, at, for: 0.2, opacity: 1 });
  thing.center = shown.at(-1) as Vec;
  stage.settles(thing, "path", at + 0.1 + duration);
  stage.change({ ids, at: at + 0.1, for: duration, ease: "power1.inOut", path: rounded(shown) });
  return thing;
}

/** Shows a line or shape, which in a step draws itself. */
function drawItself(
  stage: AnimationRecorder,
  { id }: Thing,
  start: Start | undefined,
  duration: number,
  length: number,
) {
  if (!stage.step) return;
  const at = stage.schedule(start, length);
  stage.change({ ids: [id], at, for: 0, opacity: 1 });
  stage.change({ ids: [id], at, for: duration, ease: "power1.inOut", draw: true });
}

/**
 * How many of `points` a token travels to stop just before the box `to`, so it covers neither the
 * box nor its label; all of them without a box.
 */
function stopBefore(
  stage: AnimationRecorder,
  to: string | undefined,
  points: readonly Vec[],
  { w, h }: Thing,
): number {
  // A second edge between the same boxes has an id such as `a->b-2`.
  const id = to && [to, to.replace(/-\d+$/, "")].find(stage.isKnown);
  if (!id) return points.length;
  const { x1, y1, x2, y2 } = stage.bounds(stage.one(id));
  const [dx, dy] = [w / 2 + 6, h / 2 + 6];
  const first = points.findIndex(
    ({ x, y }, i) => i > 0 && x > x1 - dx && x < x2 + dx && y > y1 - dy && y < y2 + dy,
  );
  return first < 0 ? points.length : first;
}
