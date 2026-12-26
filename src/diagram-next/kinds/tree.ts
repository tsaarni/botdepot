/**
 * Trees from nested objects: `{"CTO": {"Platform": ["Build"], "Security": []}}`. Layouts `down`
 * and `right` center each parent on its subtrees, `both` splits the root's children to the two
 * sides, and `indent` lists levels as a file tree. Lines from one parent share a trunk.
 */
import { connector } from "../arrow.ts";
import { type Kind, num } from "../context.ts";
import { layout } from "../style.ts";
import type { Box, Scene, ShapeKind, Vec } from "../types.ts";
import { addWire, type WireSpec } from "../wires.ts";

interface Node {
  id: string;
  box: Box;
  label?: string;
  kids: Node[];
  ext: number;
  center: number;
  depth: number;
  /** -1 for the left side of a `both` tree. */
  side: number;
  x: number;
  y: number;
  /**
   * Where the node's level starts, on the axis the tree grows along: its top in a `down` tree,
   * the near side toward the root otherwise. Siblings share it, so their lines share one trunk.
   */
  lead: number;
}

const spacing = layout.tree;

export const treeKind: Kind = {
  options: ["layout", "gap", "levelGap", "shape", "edge", "mono"],
  build(id, spec, ctx) {
    const layout = (spec.layout as string) ?? "down";
    const gap = num(spec.gap, layout === "indent" ? spacing.indentGap : spacing.gap);
    const levelGap = num(spec.levelGap, spacing.levelGap);
    const kind = (typeof spec.shape === "string" ? spec.shape : "box") as ShapeKind;
    const extra = spec.mono === true ? { mono: true } : {};
    const look = connector(typeof spec.edge === "string" ? spec.edge : "--");

    const make = (key: string, kids: unknown, depth: number): Node | undefined => {
      const m = /^([^:]+):\s+(.+)$/.exec(key);
      const name = m ? (m[2] as string) : key;
      const made = ctx.named(name, `tree ${id}`, kind, extra);
      if (!made) return undefined;
      const node: Node = {
        ...made,
        kids: [],
        ext: 0,
        center: 0,
        depth,
        side: 1,
        lead: 0,
        x: 0,
        y: 0,
      };
      if (m) node.label = m[1];
      const list: Array<[string, unknown]> = Array.isArray(kids)
        ? kids.flatMap((k): Array<[string, unknown]> => {
            if (typeof k === "string") return [[k, null]];
            const entries = k && typeof k === "object" ? Object.entries(k) : [];
            if (entries.length === 1) return entries as Array<[string, unknown]>;
            ctx.error(
              "tree",
              `${id}: a child of "${name}" is "Name" or {"Name": [children]}, not ${JSON.stringify(k)}.`,
              [id],
            );
            return [];
          })
        : kids && typeof kids === "object"
          ? Object.entries(kids)
          : [];
      for (const [k, v] of list) {
        const child = make(k, v, depth + 1);
        if (child) node.kids.push(child);
      }
      return node;
    };
    const roots = Object.entries(ctx.object(spec.tree, `${id}.tree`) ?? {});
    const [rootKey, rootKids] = roots[0] ?? [];
    if (roots.length > 1) {
      const others = roots.slice(1).map(([name]) => `"${name}"`);
      ctx.error(
        "tree",
        `${id}: a tree has one root, but ${others.join(", ")} ${others.length > 1 ? "stand" : "stands"} beside "${rootKey}". Move ${others.length > 1 ? "them" : "it"} inside "${rootKey}".`,
        [id],
      );
    }
    const root = rootKey ? make(rootKey, rootKids, 0) : undefined;
    if (!root) {
      ctx.error("tree", `${id}: "tree" is {"Root": {"Child": ["Leaf"]}}.`, [id]);
      return { w: 0, h: 0, ids: [id], place() {} };
    }
    const preorder = (n: Node): Node[] => [n, ...n.kids.flatMap(preorder)];
    const all = preorder(root);

    if (layout === "indent") {
      let y = 0;
      for (const n of all) {
        n.x = n.depth * spacing.indentStep;
        n.y = y;
        y += n.box.h + gap;
      }
    } else {
      const across = layout === "down";
      const cross = (n: Node) => (across ? n.box.w : n.box.h);
      const main = (n: Node) => (across ? n.box.h : n.box.w);
      const measure = (n: Node): number => {
        const kids =
          n.kids.reduce((s, k) => s + measure(k), 0) + gap * Math.max(0, n.kids.length - 1);
        n.ext = Math.max(cross(n), kids);
        return n.ext;
      };
      const assign = (n: Node, c0: number) => {
        if (!n.kids.length) {
          n.center = c0 + n.ext / 2;
          return;
        }
        const kids = n.kids.reduce((s, k) => s + k.ext, 0) + gap * (n.kids.length - 1);
        let c = c0 + (n.ext - kids) / 2;
        for (const k of n.kids) {
          assign(k, c);
          c += k.ext + gap;
        }
        n.center = ((n.kids[0] as Node).center + (n.kids[n.kids.length - 1] as Node).center) / 2;
      };
      const sides =
        layout === "both"
          ? [root.kids.filter((_, i) => i % 2 === 0), root.kids.filter((_, i) => i % 2 === 1)]
          : [root.kids];
      const levels: number[] = [];
      for (const n of all) levels[n.depth] = Math.max(levels[n.depth] ?? 0, main(n));
      const starts = [0];
      for (let d = 1; d < levels.length; d++)
        starts[d] = (starts[d - 1] as number) + (levels[d - 1] as number) + levelGap;
      sides.forEach((kids, s) => {
        const sub: Node = { ...root, kids };
        measure(sub);
        assign(sub, -sub.ext / 2);
        if (sides.length === 1) root.center = sub.center;
        const mark = (n: Node) => {
          n.side = s === 1 ? -1 : 1;
          n.kids.forEach(mark);
        };
        kids.forEach(mark);
      });
      for (const n of all) {
        const m = starts[n.depth] as number;
        const level = levels[n.depth] as number;
        if (across) {
          n.x = n.center - n.box.w / 2;
          n.y = m + (level - n.box.h) / 2;
          n.lead = m;
        } else {
          // A left-side node mirrors its right-side place around the root's center.
          n.x = n.side > 0 ? m : root.box.w - m - n.box.w;
          n.y = n.center - n.box.h / 2;
          n.lead = n.side > 0 ? m : root.box.w - m;
        }
      }
    }
    const x0 = Math.min(...all.map((n) => n.x));
    const y0 = Math.min(...all.map((n) => n.y));
    const w = Math.max(...all.map((n) => n.x + n.box.w)) - x0;
    const h = Math.max(...all.map((n) => n.y + n.box.h)) - y0;
    for (const n of all) {
      [n.x, n.y] = [n.x - x0, n.y - y0];
      n.lead -= layout === "down" ? y0 : x0;
    }

    const box: Box = {
      w,
      h,
      ids: [id, ...all.map((n) => n.id)],
      place(scene: Scene, ox: number, oy: number) {
        for (const n of all) n.box.place(scene, ox + n.x, oy + n.y);
        const lineIds: Record<string, string[]> = {};
        const wireIds: string[] = [];
        for (const p of all)
          for (const k of p.kids) {
            const pts = linePoints(p, k, layout, levelGap, ox, oy);
            const wid = ctx.register(`${p.id}->${k.id}`, "edge");
            wireIds.push(wid);
            const set = ctx.wireOptions(wid);
            const end = pts[pts.length - 1] as Vec;
            const before = pts[pts.length - 2] as Vec;
            const vertical = before.x === end.x;
            const mid = { x: (before.x + end.x) / 2, y: (before.y + end.y) / 2 };
            // The label sits by the child's leg: right of it when upright, else above it.
            const spec: WireSpec = {
              ...look,
              id: wid,
              points: pts,
              ends: [p.id, k.id],
              dashed: !!look?.dashed || set.dashed,
              label: set.label ?? k.label,
              ...set.style,
            };
            addWire(scene, ctx.ts, spec, (w, h) =>
              vertical
                ? { x: mid.x + 4, y: mid.y - h / 2, w, h }
                : { x: mid.x - w / 2, y: mid.y - h - 1, w, h },
            );
            for (const anc of [p, ...ancestors(p, root)])
              lineIds[anc.id] = [...(lineIds[anc.id] ?? []), wid, k.id];
          }
        for (const [nid, ids] of Object.entries(lineIds))
          scene.groups[`${nid}-tree`] = [nid, ...ids];
        scene.groups[id] = [...all.map((n) => n.id), ...wireIds];
      },
    };
    return box;
  },
};

function ancestors(n: Node, root: Node): Node[] {
  const path: Node[] = [];
  const find = (at: Node): boolean => {
    if (at === n) return true;
    for (const k of at.kids)
      if (find(k)) {
        path.push(at);
        return true;
      }
    return false;
  };
  find(root);
  return path;
}

/** The line from parent to child: out of the parent, along the shared trunk, into the child. */
function linePoints(
  p: Node,
  k: Node,
  layout: string,
  levelGap: number,
  ox: number,
  oy: number,
): Vec[] {
  const P = { x: ox + p.x, y: oy + p.y, w: p.box.w, h: p.box.h };
  const K = { x: ox + k.x, y: oy + k.y, w: k.box.w, h: k.box.h };
  if (layout === "indent") {
    const x = P.x + 12;
    return [
      { x, y: P.y + P.h },
      { x, y: K.y + K.h / 2 },
      { x: K.x, y: K.y + K.h / 2 },
    ];
  }
  if (layout === "down") {
    const t = oy + k.lead - levelGap / 2;
    const a = { x: P.x + P.w / 2, y: P.y + P.h };
    return dedupe([a, { x: a.x, y: t }, { x: K.x + K.w / 2, y: t }, { x: K.x + K.w / 2, y: K.y }]);
  }
  const right = k.side > 0;
  const a = { x: right ? P.x + P.w : P.x, y: P.y + P.h / 2 };
  const b = { x: right ? K.x : K.x + K.w, y: K.y + K.h / 2 };
  const t = ox + (right ? k.lead - levelGap / 2 : k.lead + levelGap / 2);
  return dedupe([a, { x: t, y: a.y }, { x: t, y: b.y }, b]);
}

function dedupe(pts: Vec[]): Vec[] {
  return pts.filter((p, i) => {
    const q = pts[i - 1];
    return !q || Math.abs(q.x - p.x) > 0.5 || Math.abs(q.y - p.y) > 0.5;
  });
}
