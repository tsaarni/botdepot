/**
 * What each call of an animation's script does: it reads its arguments, and changes the stage of
 * the recorder. Calls that move or change something take a list of targets.
 */
import { fonts } from "../../diagram-next/style.ts";
import { type Bounds, boundsOf, sample, type Vec } from "../../figure/curve.ts";
import {
  type End,
  type LastingMotion,
  plain,
  recordingLimits,
  type Tone,
} from "../../figure/recording.ts";
import { GAP_RADIUS } from "../../figure/stage-geometry.ts";
import {
  type Arguments,
  asText,
  color,
  colorOrPlain,
  count,
  degrees,
  ease,
  flag,
  id,
  index,
  type Kind,
  kind,
  label,
  lasting,
  lineEnd,
  oneOf,
  type Placement,
  placementOf,
  placing,
  type Read,
  ScriptError,
  scale,
  seconds,
  share,
  side,
  sides,
  size,
  target,
  targets,
  timing,
  units,
} from "./animation-arguments.ts";
import { codeLines } from "./animation-code.ts";
import { coordinate, readPath } from "./animation-path.ts";
import {
  type AddOptions,
  type AnimationRecorder,
  coordinates,
  type Motion,
  oneLine,
  rounded,
  type Thing,
  type Way,
} from "./animation-recorder.ts";

/** Does one call and returns what the script gets, as plain data. */
type Verb = (stage: AnimationRecorder, args: Arguments) => unknown;

/** What `pointer`, `note`, and `brace` take instead of the options that place a thing. */
const HAS_SIDE = Object.fromEntries(
  ["above", "below", "leftOf", "rightOf", "on", "at", "gap"].map((key) => [
    key,
    'It goes to the thing that it names. Choose the side with `side: "above"`, `"below"`, `"left"`, or `"right"`.',
  ]),
);
const PROPERTIES = { scale, rotate: degrees, opacity: share };
const isPointer = ({ item }: Thing) => item?.kind === "pointer" && item.span === undefined;
const pointed = kind("an id, or what a call returned; it stays on its side", target.read);

/** Does the call that `args` belong to. */
export function callVerb(stage: AnimationRecorder, args: Arguments): unknown {
  stage.countCall();
  const verb = Object.hasOwn(verbs, args.name) ? verbs[args.name] : undefined;
  if (!verb) throw new ScriptError(`There is no call "${args.name}".`);
  return verb(stage, args);
}

const motion = { ...timing, bend: units, ease };
/** What a call that adds something takes. */
const adding = { ...placing, in: target, id, tone: color };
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

/**
 * When something moves, which usually takes `usual` seconds. It is asked for once, as soon as the
 * first thing moves, so a call that changes nothing takes no time.
 */
function moving(
  stage: AnimationRecorder,
  { bend = 0, ease = "power2.inOut", ...time }: Read<typeof motion>,
  usual = 0.7,
): () => Motion {
  const duration = lasting(time, usual);
  let how: Motion | undefined;
  return () => {
    how ??= { at: stage.schedule(duration), duration, bend, ease };
    return how;
  };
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
    const named = args.get(0, "what to change", targets).filter((target) => {
      if (opacity || !stage.isGone(target)) return true;
      args.warn(
        `hide("${target}") does nothing: a message leaves by itself when its step is over. Remove the call.`,
      );
      return false;
    });
    const { lost, ...time } = args.options(1, {
      ...timing,
      ...(opacity && { lost: share }),
    } as typeof timing & { lost: typeof share });
    const things = stage.withParts(stage.findAll(named));
    const changing = things.filter(({ isHidden }) => !isHidden !== Boolean(opacity));
    if (!changing.length) return;
    const drawn = opacity ? changing.filter(drawsItself) : [];
    const usual = drawn.length ? 0.7 : 0.35;
    const duration = lasting(time, usual);
    const at = stage.schedule(duration);
    stage.fade(changing, opacity, at, drawn.length ? Math.min(0.3, duration) : duration);
    if (lost !== undefined && !(named.length === 1 && drawn.length === 1))
      throw new ScriptError("show() takes `lost` for one edge, line, or message of a sequence.");
    // Marks are at one of 24 places along a line.
    const end = lost === undefined ? 1 : Math.round(lost * 24) / 24;
    if (drawn.length) {
      for (const thing of drawn) if (thing.way) stage.keepEdge(thing.id);
      const ids = idsOf(drawn);
      stage.change({ ids, at, for: duration, ease: "power1.inOut", draw: end });
    }
    const [line] = drawn;
    if (lost !== undefined && line) markLost(stage, line, { on: line.id, at: end }, at + duration);
    if (opacity) return;
    const how = { at, duration, bend: 0, ease: "power2.inOut" as const };
    for (const thing of changing) if (thing.isTaken) stage.leave(thing, () => how);
  };
/** Whether `show` draws it from one end to the other. */
const drawsItself = ({ item, way }: Thing) =>
  way !== undefined || item?.kind === "line" || (item?.kind === "shape" && !item.dashed);

/** Puts a cross where `thing` is lost, once it got there. The two leave together. */
function markLost(
  stage: AnimationRecorder,
  thing: Thing,
  place: { on: string | [End, End]; at: number },
  at: number,
) {
  const none = { center: { x: 0, y: 0 }, w: 0, h: 0, cuts: thing.id };
  const naming = stage.naming("lost", undefined);
  const mark = stage.addItem({ kind: "cross", ...place }, none, naming, { tone: "error" }, false);
  stage.fade([mark], 1, at, 0.2);
  thing.mark = mark;
}

const effect =
  (name: "pulse" | "shake", duration: number): Verb =>
  (stage, args) => {
    const things = stage.findAll(args.get(0, "what to change", targets));
    const time = lasting(args.options(1, timing), duration);
    const at = stage.schedule(time);
    // It leaves nothing behind, so there is nothing to see before the steps.
    if (stage.step) stage.change({ ids: idsOf(things), at, for: time, effect: name });
  };

/** Starts a motion that goes on until `rest`. It takes no time, so the next call goes along with it. */
const lastingMotion =
  (motion: LastingMotion): Verb =>
  (stage, args) => {
    const things = stage.findAll(args.get(0, "what to move", targets));
    args.options(1, {});
    const wrong = things.find((thing) => motion === "spin" && !stage.canSpin(thing));
    if (wrong)
      throw new ScriptError(
        `"${wrong.id}" has no outline that can turn. spin() is for a box, token, dot, or icon; flow() is for an edge.`,
      );
    stage.keepMoving(things, motion, stage.schedule(0));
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
    const read = args.read(value, one);
    if (read === undefined)
      throw new ScriptError(`${args.name}() needs ${what} for "${key}": ${value.wants}.`);
    return [stage.findAll(args.read(targets, key) ?? []), read];
  });
  return { pairs, options: args.options(1, kinds) };
}

const verbs: Record<string, Verb> = {
  step: (stage, args) => stage.beginStep(args.get(0, "its text", label)),
  endStep: (stage) => stage.endStep(),
  beginBlock: (stage, args) =>
    stage.beginBlock(
      args.get(0, "its kind", oneOf("a block", ["inOrder", "together"])),
      args.has(1) ? args.get(1, "a delay", seconds) : 0,
    ),
  endBlock: (stage, args) => stage.endBlock(args.get(0, "its depth", index)),
  // The rest of `stagger` and of `set` with a function is in the sandbox, which can call them.
  stagger: (_, args) => args.options(0, { every: seconds }).every ?? 0.15,
  each: (stage, args) =>
    args
      .get(0, "ids", targets)
      .flatMap((name) => stage.find(name))
      .flatMap((thing) => (thing.holds?.things ?? [thing]).map(returned)),
  labels: (stage, args) =>
    args
      .get(0, "what to change", targets)
      .flatMap((name) => stage.find(name))
      .map((thing) => [returned(thing), stage.labelOf(thing)]),
  wait: (stage, args) => {
    if (!stage.step) throw new ScriptError("wait() goes inside step(text, () => { ... }).");
    stage.schedule(args.get(0, "a time", seconds));
  },
  option: (stage, args) => {
    const name = args.get(0, "a name", label);
    const list = kind(`an array of 1 to ${recordingLimits.values} values`, (value) => {
      const values = Array.isArray(value) ? value.map((one) => args.read(label, one)) : [];
      const isList = values.length > 0 && values.length <= recordingLimits.values;
      return isList && values.every((one) => one !== undefined) ? (values as string[]) : undefined;
    });
    return stage.option(name, args.get(1, "its choices", list));
  },

  center: (stage, args) => plainPoint(stage.center(stage.one(args.get(0, "a thing", target)))),
  bounds: (stage, args) => {
    const { x1, y1, x2, y2 } = stage.area(args.get(0, "a thing", target));
    return { left: x1, top: y1, right: x2, bottom: y2 };
  },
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
  code: (stage, args) => {
    const source = args.get(0, "its lines", kind("a text", asText));
    const { lang, title, ...options } = addOptions(args, 1, { lang: id, title: label });
    if (options.place && "in" in options.place)
      throw new ScriptError("A block of code cannot go into a container. Place it beside one.");
    const block = stage.beginBlock("together");
    const added = stage.addCode(codeLines(source), {
      ...options,
      ...(lang && { lang }),
      ...(title && { title }),
    });
    stage.endBlock(block);
    return returned(added);
  },
  pointer: (stage, args) => {
    const text = args.get(0, "a label, which can be empty", label);
    const at = args.get(1, "what it points at", target);
    const { side: where = "below", ...look } = args.options(2, { side, id, tone: color }, HAS_SIDE);
    return returned(stage.addPointer(text, at, where, look));
  },
  note: (stage, args) => {
    const about = args.get(0, "what it is about", target);
    const text = args.get(1, "a text", label);
    const kinds = { side, size: sides, id, tone: color };
    return returned(stage.addNote(text, about, args.options(2, kinds, HAS_SIDE)));
  },
  brace: (stage, args) => {
    const along = args.get(0, "what it goes along", targets);
    const text = args.has(1) ? args.get(1, "a label", label) : "";
    const { side: where, ...look } = args.options(2, { side, id, tone: color }, HAS_SIDE);
    return returned(stage.addBrace(text, along, where, look));
  },
  shape: (stage, args) => {
    const d = args.get(0, "an SVG path", kind("a text", asText));
    const path = readPath(d.slice(0, 20_000));
    if (!path)
      throw new ScriptError(
        `shape() needs an SVG path, such as "M100 80 L200 80", not "${d.slice(0, 60)}".`,
      );
    const kinds = { ...timing, id, tone: color, fill: flag, dashed: flag };
    const { fill, dashed, ...rest } = args.options(1, kinds);
    const duration = lasting(rest, 0.7);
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
    if (!dashed) drawItself(stage, thing, duration, duration);
    return returned(thing);
  },

  send: (stage, args) => {
    if (!stage.step) throw new ScriptError("send() goes inside step(text, () => { ... }).");
    const isList = Array.isArray(args.at(0));
    const routes = isList ? args.get(0, "edges", targets) : [args.get(0, "an edge", target)];
    const text = args.has(1) ? args.get(1, "a label", label) : "";
    const kinds = {
      ...timing,
      tone: color,
      id,
      dx: units,
      dy: units,
      lost: share,
      into: flag,
      keep: flag,
    };
    const options = args.options(2, kinds);
    if (options.into && (options.lost !== undefined || options.keep))
      throw new ScriptError("send() takes one of `into`, `lost`, and `keep`: `into` ends it.");
    const ways = routes.map((route) => stage.waysOf(route));
    const times = ways.map(({ hops }) => lasting(options, 0.9 * hops));
    const after = options.into || options.lost !== undefined ? 0.2 : 0;
    const at = stage.schedule(Math.max(0.2, 0.1 + Math.max(...times)) + after);
    const sent = ways.map((way, i) =>
      returned(message(stage, way, text, at, times[i] as number, options)),
    );
    return isList ? sent : sent[0];
  },
  move: (stage, args) => {
    const names = args.get(0, "what to move", targets);
    const to = args.at(1);
    const pointers = names.flatMap((name) => stage.find(name)).filter(isPointer);
    if (pointers.length === names.length && pointers.length) {
      const how = moving(stage, args.options(2, motion));
      const at = args.get(1, "what it points at now", pointed);
      for (const pointer of pointers) stage.aim(pointer, at, how);
      return;
    }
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
    const how = isNew ? () => stage.showing(first) : moving(stage, options);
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
    if (a !== b) stage.swap(a, b, moving(stage, { bend, ...options }, 0.9));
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
    stage.fade(stage.findAll([old.id]), 0, at, duration);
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
      lost: share,
      bend: units,
    };
    const options = args.options(2, kinds);
    const { label: text, dashed, head = true, lost, bend = 0, ...rest } = options;
    const duration = lasting(options, 0.7);
    const isNamed = [args.at(0), args.at(1)].every((end) => typeof end === "string");
    const own = rest.id ?? (isNamed ? `${from}->${to}` : stage.lineId("line"));
    if (stage.isKnown(own))
      throw new ScriptError(`There is already a line "${own}". Give this one another id.`);
    const [first, last] = [from, to].map((end): End => {
      if (typeof end !== "string") return [end.x, end.y];
      const thing = stage.one(end);
      thing.stays = true;
      return thing.id;
    }) as [End, End];
    const item = {
      kind: "line",
      from: first,
      to: last,
      head,
      bend,
      ...(text && { label: oneLine(text) }),
      ...(dashed && { dashed }),
      ...(lost !== undefined && { lost }),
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
    drawItself(stage, thing, duration, length);
    return returned(thing);
  },
  cut: (stage, args) => {
    const isList = Array.isArray(args.at(0));
    const routes = isList ? args.get(0, "lines", targets) : [args.get(0, "a line", target)];
    const { at = 0.5, id: name, tone = "error" } = args.options(1, { at: share, id, tone: color });
    const block = stage.beginBlock("together");
    const crosses = routes.map((route) => {
      const { on, isBack } = stage.way(route);
      const item = { kind: "cross", on, at: isBack ? 1 - at : at } as const;
      const cuts = typeof on === "string" ? { cuts: on } : {};
      const none = { center: { x: 0, y: 0 }, w: 0, h: 0, ...cuts };
      const naming = stage.naming("cut", name ?? `cut-${route}`);
      return returned(stage.addItem(item, none, naming, { tone }));
    });
    stage.endBlock(block);
    return isList ? crosses : crosses[0];
  },

  animate: (stage, args) => {
    const things = stage.findAll(args.get(0, "what to change", targets));
    const { opacity, ...rest } = args.options(1, PROPERTIES, {
      x: "Use `move`, which also takes `dx` and `dy`.",
      y: "Use `move`, which also takes `dx` and `dy`.",
    });
    const to = { ...rest, ...(opacity !== undefined && { alpha: opacity }) };
    if (!Object.keys(to).length)
      throw new ScriptError("animate() needs `scale`, `rotate`, or `opacity`.");
    const options = args.options(2, { ...timing, ease, repeat: count });
    const { repeat = 1 } = options;
    const duration = lasting(options, 0.7);
    const at = stage.schedule(duration * repeat);
    const how = { at, duration, ease: options.ease ?? "power2.inOut" };
    stage.animate(things, to, repeat, how);
  },
  properties: (stage, args) =>
    stage.findAll(args.get(0, "what to change", targets)).map((thing) => {
      const { scale, rotate, alpha } = { ...plain, ...thing.properties };
      return [returned(thing), { scale, rotate, opacity: alpha }];
    }),
  flow: (stage, args) => {
    const routes = args.get(0, "edges", targets);
    const { stagger = 0 } = args.options(1, { stagger: seconds });
    const at = stage.schedule(0);
    const every = Math.max(FLOW_EVERY, stagger * routes.length);
    for (const [i, route] of routes.entries())
      for (const { thing, isBack } of stage.hopsOf(route))
        stage.keepMoving([thing], isBack ? "back" : "flow", at, [every, i * stagger]);
  },
  spin: lastingMotion("spin"),
  blink: lastingMotion("blink"),
  rest: (stage, args) => {
    args.options(1, {});
    const names = args.has(0) ? args.get(0, "what to rest", targets) : undefined;
    const moving = names
      ? names.flatMap((name) => {
          const things = name.includes("->")
            ? stage.hopsOf(name).map(({ thing }) => thing)
            : stage.findAll([name]);
          const found = things.filter(({ motion }) => motion);
          if (!found.length)
            args.warn(
              `rest("${name}") does nothing: no flow(), spin(), or blink() moves it. Remove the call, or name what moves.`,
            );
          return found;
        })
      : stage.inMotion();
    stage.keepMoving(moving, "rest", stage.schedule(0));
  },
  zoom: (stage, args) => {
    const names = args.has(0) ? args.get(0, "what to show", targets) : undefined;
    stage.zoom(names, moving(stage, args.options(1, { ...timing, ease }), 0.8));
  },

  show: fade(1),
  hide: fade(0),
  pulse: effect("pulse", 0.5),
  shake: effect("shake", 0.42),
  tone: (stage, args) => {
    const { pairs, options } = values(stage, args, "a color", colorOrPlain, timing);
    const duration = lasting(options, 0.35);
    const at = stage.schedule(duration);
    for (const [things, name] of pairs) stage.tone(things, name, at, duration);
  },
  spotlight: (stage, args) => {
    const things = args.has(0) ? stage.findAll(args.get(0, "what to light up", targets)) : [];
    const name: Tone = args.has(1) ? args.get(1, "a color", color) : "accent";
    const duration = lasting(args.options(2, timing), 0.35);
    stage.spotlight(things, name, stage.schedule(duration), duration);
  },
  set: (stage, args) => {
    const kinds = { ...timing, tone: colorOrPlain };
    // What a container holds and the cross of a message keep their text.
    const { pairs, options } = values(stage, args, "a text", label, kinds);
    const { tone, ...time } = options;
    const isCounting = pairs.some(([things, text]) =>
      things.some((thing) => stage.countsTo(thing, text).length),
    );
    const how = moving(stage, time, isCounting ? 0.8 : 0.35);
    for (const [things, text] of pairs) {
      const inside = new Set(things.flatMap(({ holds, mark }) => [...(holds?.things ?? []), mark]));
      const own = things.filter((thing) => !inside.has(thing));
      for (const thing of own) stage.relabel(thing, text, how);
      if (tone) stage.tone(own, tone, how().at, how().duration);
    }
  },
  focus: (stage, args) => {
    const lit = args.has(0) ? stage.findAll(args.get(0, "what to show", targets)) : undefined;
    const duration = lasting(args.options(1, timing), 0.35);
    const { ids, dim } = stage.focused(lit);
    stage.change({ ids, dim, at: stage.schedule(duration), for: duration });
  },
};

/** The least time between two dots of a flow at one place. */
const FLOW_EVERY = 0.5;

/** How wide the cross of a lost message is. */
const CROSS = 2 * GAP_RADIUS;

/** Sends one token along `way`, from `at` within the step. */
function message(
  stage: AnimationRecorder,
  way: Way,
  text: string,
  at: number,
  duration: number,
  {
    tone,
    id,
    dx = 0,
    dy = 0,
    lost,
    into,
    keep,
  }: {
    tone?: Tone;
    id?: string;
    dx?: number;
    dy?: number;
    lost?: number;
    into?: boolean;
    keep?: boolean;
  },
): Thing {
  const points = sample(way.points, 96).map(({ x, y }) => ({ x: x + dx, y: y + dy }));
  const look = { place: { at: points[0] as Vec }, ...(tone && { tone }), ...(id && { id }) };
  const thing = stage.labeled("token", text, look, false);
  thing.isMessage = true;
  if (thing.item?.kind === "token")
    thing.item.sent = {
      route: way.route,
      ...(lost !== undefined && { lost: true }),
      ...(into && { into: true }),
    };
  if (keep) thing.stays = true;
  let count = into ? points.length : stopBefore(stage, way, points, thing);
  let cross = points[0] as Vec;
  if (lost !== undefined) {
    // The cross is where the way goes on from the token, and both stay clear of the receiver and
    // its arrowhead.
    const last = stopBefore(stage, way, points, { w: CROSS, h: CROSS }) - 1;
    const [dx, dy] = [(thing.w + CROSS) / 2 + 3, (thing.h + CROSS) / 2 + 3];
    const after = (from: number) => {
      const { x, y } = points[from] as Vec;
      const found = points.findIndex(
        (one, i) => i > from && (Math.abs(one.x - x) > dx || Math.abs(one.y - y) > dy),
      );
      return found < 0 ? points.length : found;
    };
    let stop = Math.round(96 * lost);
    while (stop > 0 && after(stop) > last) stop -= 1;
    count = stop + 1;
    cross = points[Math.min(after(stop), points.length - 1)] as Vec;
  }
  const shown = points.slice(0, Math.max(2, count));
  const ids = [thing.id];
  const arrives = at + 0.1 + duration;
  stage.fade([thing], 1, at, Math.min(0.2, arrives - at));
  thing.center = shown.at(-1) as Vec;
  stage.change({ ids, at: at + 0.1, for: duration, ease: "power1.inOut", path: rounded(shown) });
  if (into) stage.fade([thing], 0, arrives, 0.2);
  if (lost !== undefined) {
    const place: End = [coordinate(cross.x), coordinate(cross.y)];
    markLost(stage, thing, { on: [place, place], at: 0 }, arrives);
    if (thing.mark) Object.assign(thing.mark, { isMessage: true, stays: keep === true });
  }
  return thing;
}

/** Shows a line or shape, which in a step draws itself. */
function drawItself(stage: AnimationRecorder, thing: Thing, duration: number, length: number) {
  if (!stage.step) return;
  const at = stage.schedule(length);
  stage.fade([thing], 1, at, 0);
  stage.change({ ids: [thing.id], at, for: duration, ease: "power1.inOut", draw: 1 });
}

/**
 * How many of `points` a token travels to stop just before the box `to` and the arrowhead at it, so
 * it covers neither; all of them without a box and an arrowhead.
 */
function stopBefore(
  stage: AnimationRecorder,
  { to, head }: Way,
  points: readonly Vec[],
  { w, h }: { w: number; h: number },
): number {
  // A second edge between the same boxes has an id such as `a->b-2`.
  const id = to && [to, to.replace(/-\d+$/, "")].find(stage.isKnown);
  const covers = ({ x, y }: Vec, { x1, y1, x2, y2 }: Bounds, gap: number) => {
    const [dx, dy] = [w / 2 + gap, h / 2 + gap];
    return x > x1 - dx && x < x2 + dx && y > y1 - dy && y < y2 + dy;
  };
  const box = id && stage.bounds(stage.one(id));
  const first = points.findIndex(
    (point, i) => i > 0 && ((box && covers(point, box, 6)) || (head && covers(point, head, 2))),
  );
  return first < 0 ? points.length : first;
}
