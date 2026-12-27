/**
 * The document as the compiler sees it: node specs by id with `set` merged in, the kinds that lay
 * out composite nodes, id bookkeeping, and diagnostics with hints. Kinds receive it to build boxes.
 */
import { type ArrowLine, parseArrow } from "./arrow.ts";
import { type NodeSpec, shapeBox, shapeDefs } from "./shapes.ts";
import { fonts } from "./style.ts";
import { slug, Typesetter } from "./text.ts";
import type { Box, Diagnostic, Head, Lookups, ShapeKind, Side, Style } from "./types.ts";

/** `v` when it is a number, else `fallback`. */
export const num = (v: unknown, fallback: number): number => (typeof v === "number" ? v : fallback);

/** A JSON object as the document holds it. */
export type Json = Record<string, unknown>;

/** A composite node: its key in a node object, the options it takes, and how it lays out. */
export interface Kind {
  options: readonly string[];
  build(id: string, spec: Json, ctx: Context): Box;
}

/** What `set` gives a wire, from `Context.wireOptions`. */
export interface WireOptions {
  opts: Json;
  style: Style;
  dashed: boolean;
  /** Replaces the label the source draws. */
  label?: string;
}

/** A top-level edge, parsed. */
export interface EdgeSpec extends Style {
  id: string;
  from: string;
  to: string;
  dashed: boolean;
  head?: Head;
  tail?: Head;
  label?: string;
  route?: "straight" | "hv" | "vh";
  bend?: number;
  loop?: Side;
  exit?: Side;
  enter?: Side;
}

const styleKeys = ["role", "category", "stepOnly"] as const;
const shapeKeys = "sub icon width height mono replicas labelSide pin id inlineIcon".split(" ");
/** Sides of drawn groups, by group id. */
export type Lanes = ReadonlyMap<string, ReadonlySet<Side>>;

/** What `set` may give any wire, besides the style keys. */
const wireKeys = ["label", "dashed"];
/** What `set` may give a top-level edge besides, for routing. */
const routeKeys = ["route", "bend", "loop", "exit", "enter"];
const roles = ["default", "accent", "warning", "muted", "external"];
const sides = ["top", "right", "bottom", "left"];
/** The values each enumerated edge option takes. */
const edgeValues: Record<string, string[]> = {
  route: ["straight", "hv", "vh"],
  loop: sides,
  exit: sides,
  enter: sides,
};

export class Context {
  readonly ts: Typesetter;
  readonly diagnostics: Diagnostic[] = [];
  /** Every element id, with what it is, for `set` and steps. */
  readonly ids = new Map<string, string>();
  readonly edges: EdgeSpec[] = [];
  readonly categories: string[] = [];
  private readonly nodes: Json;
  private readonly sets = new Map<string, Json>();
  private readonly placed = new Set<string>();
  private readonly kinds: Record<string, Kind>;
  readonly lookups: Lookups;
  /** Drawn groups to the sides where they need room for a line beside their contents. */
  readonly lanes: Lanes;

  constructor(doc: Json, lookups: Lookups, kinds: Record<string, Kind>, lanes: Lanes = new Map()) {
    this.lanes = lanes;
    this.lookups = lookups;
    this.ts = new Typesetter(lookups.measure);
    this.kinds = kinds;
    this.nodes = this.object(doc.nodes, "nodes") ?? {};
    const set = this.object(doc.set, "set") ?? {};
    for (const [keys, value] of Object.entries(set)) {
      const opts = this.object(value, `set["${keys}"]`);
      if (!opts) continue;
      for (const id of keys.split(/[\s,]+/).filter(Boolean))
        this.sets.set(id, { ...this.sets.get(id), ...opts });
    }
    for (const id of Object.keys(this.nodes)) this.ids.set(id, "node");
    this.parseEdges(doc.edges);
  }

  /** Report an error: the source is wrong, and the result is not `ok`. */
  error(code: string, message: string, ids: string[] = []) {
    this.diagnostics.push({ severity: "error", code, message, ids });
  }

  /** Report a warning: the figure draws, but reads worse than it could. */
  warn(code: string, message: string, ids: string[] = []) {
    this.diagnostics.push({ severity: "warning", code, message, ids });
  }

  object(value: unknown, where: string): Json | undefined {
    if (value === undefined) return undefined;
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Json;
    this.error("type", `${where} must be an object.`);
    return undefined;
  }

  /**
   * Register a derived element id; one that is taken, by a node key included, gets `-2`, `-3`.
   * Returns the id used.
   */
  register(id: string, what: string): string {
    let unique = id;
    for (let n = 2; this.ids.has(unique); n++) unique = `${id}-${n}`;
    this.ids.set(unique, what);
    return unique;
  }

  /**
   * What `set` gives wire `id`, checked against the wire keys and `keys`: the options, the style,
   * whether it is dashed, and a label that replaces the drawn one. Call once per wire, since
   * checking reports.
   */
  wireOptions(id: string, keys: readonly string[] = []): WireOptions {
    const opts = this.options(id);
    this.checkKeys(opts, [...wireKeys, ...keys], id);
    return {
      opts,
      style: this.style(opts, id),
      dashed: opts.dashed === true,
      ...(typeof opts.label === "string" && { label: opts.label }),
    };
  }

  /** The options `set` gives an id, merged over `own`. */
  options(id: string, own: Json = {}): Json {
    return { ...own, ...this.sets.get(id) };
  }

  /** The style options of an element, checked, with its category registered for the legend. */
  style(opts: Json, id: string): Style {
    const role = opts.role as string | undefined;
    if (role !== undefined && !roles.includes(role))
      this.error("role", `${id}: role "${role}" is unknown.${this.near(role, roles)}`, [id]);
    const category = typeof opts.category === "string" ? opts.category : undefined;
    if (category && !this.categories.includes(category)) {
      this.categories.push(category);
      if (this.categories.length === 5)
        this.warn(
          "categories",
          `Only four categories get colors; "${category}" has none. Merge categories.`,
          [id],
        );
    }
    return {
      ...(role && role !== "default" && { role: role as Style["role"] }),
      ...(category && { category }),
      ...(opts.stepOnly === true && { stepOnly: true }),
    };
  }

  /**
   * `spec[key]` when it is a number above 0 (and an integer, when `whole`), or `fallback` when it
   * is unset. Anything else is reported under code `key` and gives `fallback`.
   */
  positive(spec: Json, key: string, fallback: number, id: string, whole = false): number {
    const v = spec[key];
    if (v === undefined) return fallback;
    if (typeof v === "number" && v > 0 && (!whole || Number.isInteger(v))) return v;
    this.error(key, `${id}: "${key}" is ${whole ? "a whole number" : "a number"} above 0.`, [id]);
    return fallback;
  }

  /**
   * The index of `name` in `names`, else in `ids`; else -1, reported as not a `what` of `owner`
   * in line `where`.
   */
  indexOf(name: string, names: string[], what: string, owner: string, where: string, ids = names) {
    const i = names.includes(name) ? names.indexOf(name) : ids.indexOf(name);
    if (i < 0)
      this.error(
        "unknown-id",
        `"${where}": "${name}" is not a ${what} of ${owner}.${this.near(name, names)}`,
        [owner],
      );
    return i;
  }

  /** Check an options object against the keys an element takes, with a hint for typos. */
  checkKeys(opts: Json, allowed: readonly string[], id: string) {
    for (const key of Object.keys(opts))
      if (!allowed.includes(key) && !(styleKeys as readonly string[]).includes(key))
        this.warn(
          "option",
          `${id}: unknown option "${key}".${this.near(key, [...allowed, ...styleKeys])}`,
          [id],
        );
  }

  /** " Did you mean "x"?" for the closest of `names`, or nothing. */
  near(name: string, names: Iterable<string>): string {
    let best: string | undefined;
    let score = Math.max(2, name.length / 3);
    for (const n of names) {
      const d = distance(name, n);
      if (d <= score) [best, score] = [n, d];
    }
    return best ? ` Did you mean "${best}"?` : "";
  }

  has(id: string): boolean {
    return id in this.nodes;
  }

  /** Whether node `id` is a group, drawn or not. */
  isGroup(id: string): boolean {
    const node = this.nodes[id];
    return !!node && typeof node === "object" && "group" in node;
  }

  /**
   * The box of node `id`, laid out by its kind. Each node is placed once: a second placement is
   * reported. `owner` names who places it, for that message.
   */
  box(id: string, owner: string): Box | undefined {
    if (!(id in this.nodes)) {
      this.error(
        "unknown-id",
        `${owner} names "${id}", which is not in nodes.${this.near(id, Object.keys(this.nodes))}`,
        [id],
      );
      return undefined;
    }
    if (this.placed.has(id)) {
      this.error("placed-twice", `"${id}" is placed twice; ${owner} places it again. Keep one.`, [
        id,
      ]);
      return undefined;
    }
    this.placed.add(id);
    const raw = this.nodes[id];
    const spec: Json =
      typeof raw === "string" ? { box: raw } : (this.object(raw, `nodes.${id}`) ?? {});
    const kindKey = Object.keys(this.kinds).find((k) => k in spec);
    if (kindKey) {
      const kind = this.kinds[kindKey] as Kind;
      const opts = this.options(id, spec);
      this.checkKeys(opts, [kindKey, ...kind.options], id);
      return kind.build(id, opts, this);
    }
    return this.shape(id, spec);
  }

  /** A shape node from its spec: the one key that names its kind, and its options. */
  shape(id: string, spec: Json, defaultKind: ShapeKind = "box"): Box {
    const opts = this.options(id, spec);
    const kinds = Object.keys(shapeDefs).filter((k) => k in opts && k !== "cell");
    if (kinds.length > 1)
      this.error("kind", `${id} has two kinds: ${kinds.join(", ")}. Keep one.`, [id]);
    const kind = (kinds[0] ?? defaultKind) as ShapeKind;
    if (!kinds.length && !("label" in opts)) {
      const key = Object.keys(opts)[0] ?? "";
      this.error(
        "kind",
        `${id} has no kind.${this.near(key, [...Object.keys(shapeDefs), ...Object.keys(this.kinds)])} A node is "Label" or {"box": "Label", ...}.`,
        [id],
      );
    }
    this.checkKeys(opts, [kind, "label", ...shapeKeys], id);
    if (typeof opts.icon === "string" && !this.lookups.icons.body(opts.icon))
      this.warn(
        "icon",
        `${id}: no icon "${opts.icon}".${this.near(opts.icon, this.lookups.icons.names)}`,
        [id],
      );
    const label = String(opts[kind] ?? opts.label ?? "");
    const node: NodeSpec = {
      ...this.style(opts, id),
      kind,
      label,
      ...(typeof opts.sub === "string" && { sub: opts.sub }),
      ...(typeof opts.icon === "string" &&
        this.lookups.icons.body(opts.icon) && { icon: opts.icon }),
      ...(typeof opts.width === "number" && { width: opts.width }),
      ...(typeof opts.height === "number" && { height: opts.height }),
      ...(opts.mono === true && { mono: true }),
      ...(typeof opts.replicas === "number" && {
        replicas: Math.min(4, Math.max(1, opts.replicas)),
      }),
      ...(typeof opts.labelSide === "string" && {
        labelSide: opts.labelSide as NodeSpec["labelSide"],
      }),
      ...(typeof opts.pin === "number" && { pin: opts.pin }),
      ...(opts.inlineIcon === true && { inlineIcon: true, bold: true }),
    };
    return shapeBox(id, node, this.ts);
  }

  /**
   * The box of a name a kind lists: a node id, or else a new node labeled with the name, of
   * `kind`, whose id is the name's slug. Returns the id with the box.
   */
  named(
    name: string,
    owner: string,
    kind: ShapeKind = "box",
    extra: Json = {},
  ): { id: string; box: Box } | undefined {
    if (this.has(name)) {
      const box = this.box(name, owner);
      return box && { id: name, box };
    }
    const id = this.register(slug(name), "node");
    this.placed.add(id);
    return { id, box: this.shape(id, { [kind]: name, ...extra }, kind) };
  }

  /** Nodes no grid or kind placed. */
  unplaced(): string[] {
    return Object.keys(this.nodes).filter((id) => !this.placed.has(id));
  }

  /** Parse an arrow line, reporting a malformed one. */
  arrow(text: unknown, where: string): ArrowLine | undefined {
    if (typeof text !== "string") {
      this.error("edge", `${where}: an edge is a string such as "a -> b: label".`);
      return undefined;
    }
    const parsed = parseArrow(text);
    if (typeof parsed === "string") {
      this.error("edge", parsed);
      return undefined;
    }
    return parsed;
  }

  /**
   * Parses the `edges` strings into `this.edges`, one spec per source and target of each hop
   * (`a, b -> c`, `a -> b -> c`), with the `set` options of its id `from->to`. A chain's label
   * is dropped with a warning. Errors go to the diagnostics, and a bad entry is skipped.
   */
  private parseEdges(list: unknown) {
    if (list === undefined) return;
    if (!Array.isArray(list)) return this.error("type", "edges must be an array of strings.");
    for (const text of list) {
      const line = this.arrow(text, "edges");
      if (!line) continue;
      const chain = line.hops.length > 1;
      for (const hop of line.hops)
        for (const from of hop.from)
          for (const to of hop.to) {
            const id = this.register(`${from}->${to}`, "edge");
            const { opts, style, dashed, label: setLabel } = this.wireOptions(id, routeKeys);
            for (const [key, values] of Object.entries(edgeValues))
              if (opts[key] !== undefined && !values.includes(opts[key] as string)) {
                this.error(
                  "option",
                  `${id}: ${key} is one of ${values.map((v) => `"${v}"`).join(", ")}.${this.near(String(opts[key]), values)}`,
                  [id],
                );
                delete opts[key];
              }
            const label = setLabel ?? (chain ? undefined : line.label);
            this.edges.push({
              id,
              from,
              to,
              dashed: dashed || line.dashed,
              ...(line.head && { head: line.head }),
              ...(line.tail && { tail: line.tail }),
              ...(label !== undefined && { label }),
              ...style,
              ...(opts.route !== undefined && { route: opts.route as EdgeSpec["route"] }),
              ...(typeof opts.bend === "number" && { bend: opts.bend }),
              ...(opts.loop !== undefined && { loop: opts.loop as EdgeSpec["loop"] }),
              ...(opts.exit !== undefined && { exit: opts.exit as Side }),
              ...(opts.enter !== undefined && { enter: opts.enter as Side }),
            });
          }
      if (line.label && chain)
        this.warn("edge-label", `"${text}": a chain takes no label; split it to label one hop.`);
    }
  }

  /** Width of an edge label, for gap widening. */
  labelWidth(label: string): number {
    return this.ts.width(label, fonts.edge);
  }
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0] as number;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j] as number;
      row[j] = Math.min(
        cur + 1,
        (row[j - 1] as number) + 1,
        prev + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      prev = cur;
    }
  }
  return row[b.length] as number;
}
