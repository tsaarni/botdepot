/**
 * Session avatars: a glyph built from a basic form and a symmetry-preserving treatment, a hue, and a
 * polarity, all derived from the session id. Also the distance that tells how alike two avatars look.
 */

/** One path of a glyph in the -10..10 box: filled, filled with holes (even-odd), or stroked. */
export interface AvatarPath {
  paint: "fill" | "holes" | "line";
  d: string;
}

/** A glyph: its paths, and the features `avatarDistance` compares. */
export interface AvatarGlyph {
  /** Form id and turn, e.g. `triangle@180`. */
  name: string;
  treatment: string;
  /** Treatments of one kind (solid, line, hole, half, copies) look alike. */
  family: string;
  /** The outline seen at a glance: the form, or the arrangement for copies. */
  silhouette: string;
  paths: AvatarPath[];
}

/** A point in glyph units. */
type Point = readonly [number, number];

/** A basic form: a polygon of unit radius, sized so every form has about the same ink area. */
interface Form {
  id: string;
  points: Point[];
  /** Rotations in degrees that make a new silhouette. */
  turns: number[];
  /** Mirror axes before turning: `v` splits left and right, `h` top and bottom. */
  axes: ("v" | "h")[];
  /** An outline reads at 14px. */
  hollow?: boolean;
  /** Room for a hole or a dot in the middle. */
  roomy?: boolean;
  /** Copies of it stay apart at 14px. */
  simple?: boolean;
  /** Vertical offset of the visual center from the origin, in unit radii. */
  centerY?: number;
}

const polygon = (n: number, r: number, start = -90): Point[] =>
  Array.from({ length: n }, (_, k) => {
    const a = ((start + (360 / n) * k) * Math.PI) / 180;
    return [r * Math.cos(a), r * Math.sin(a)];
  });

const PLUS_W = 0.36;
const PLUS_E = 1.05;

const FORMS: Form[] = [
  {
    id: "circle",
    points: polygon(64, 0.92),
    turns: [0],
    axes: ["v", "h"],
    hollow: true,
    simple: true,
  },
  {
    id: "square",
    points: [
      [-0.82, -0.82],
      [0.82, -0.82],
      [0.82, 0.82],
      [-0.82, 0.82],
    ],
    turns: [0],
    axes: ["v", "h"],
    hollow: true,
    roomy: true,
    simple: true,
  },
  {
    id: "diamond",
    points: [
      [0, -1.15],
      [1.15, 0],
      [0, 1.15],
      [-1.15, 0],
    ],
    turns: [0],
    axes: ["v", "h"],
    hollow: true,
    roomy: true,
    simple: true,
  },
  {
    id: "triangle",
    points: [
      [0, -0.98],
      [1.04, 0.82],
      [-1.04, 0.82],
    ],
    turns: [0, 180],
    axes: ["v"],
    hollow: true,
    roomy: true,
    simple: true,
    centerY: 0.22,
  },
  { id: "hexagon", points: polygon(6, 1), turns: [0], axes: ["v", "h"], hollow: true, roomy: true },
  {
    id: "plus",
    points: [
      [-PLUS_W, -PLUS_E],
      [PLUS_W, -PLUS_E],
      [PLUS_W, -PLUS_W],
      [PLUS_E, -PLUS_W],
      [PLUS_E, PLUS_W],
      [PLUS_W, PLUS_W],
      [PLUS_W, PLUS_E],
      [-PLUS_W, PLUS_E],
      [-PLUS_W, PLUS_W],
      [-PLUS_E, PLUS_W],
      [-PLUS_E, -PLUS_W],
      [-PLUS_W, -PLUS_W],
    ],
    turns: [0, 45],
    axes: [],
    roomy: true,
  },
  {
    id: "star",
    points: polygon(8, 1, -90).map(([x, y], k) =>
      k % 2 ? [x * 0.42, y * 0.42] : [x * 1.25, y * 1.25],
    ),
    turns: [0, 45],
    axes: [],
    roomy: true,
  },
  {
    id: "hourglass",
    points: [
      [-0.92, -1],
      [0.92, -1],
      [0.17, 0],
      [0.92, 1],
      [-0.92, 1],
      [-0.17, 0],
    ],
    turns: [0, 90],
    axes: ["v", "h"],
    hollow: true,
  },
];

/** Unit radius in box units. */
const R = 7;
/** Stroke width of `line` paths, in box units. */
export const AVATAR_STROKE = 2.2;
/** Width of a round-join stroke in the fill color that softens the corners of filled paths. */
export const AVATAR_CORNER = 0.6;

interface Placement {
  x?: number;
  y?: number;
  scale?: number;
  turn?: number;
  mirrorX?: boolean;
  mirrorY?: boolean;
}

/** The form's points turned, mirrored, scaled to box units, and moved. */
function place(
  form: Form,
  { x = 0, y = 0, scale = 1, turn = 0, mirrorX, mirrorY }: Placement,
): Point[] {
  const a = (turn * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return form.points.map(([px, py]) => {
    const tx = px * cos - py * sin;
    const ty = px * sin + py * cos;
    return [x + tx * (mirrorX ? -1 : 1) * R * scale, y + ty * (mirrorY ? -1 : 1) * R * scale];
  });
}

const round = (n: number) => String(Math.round(n * 100) / 100);
const pathData = (points: Point[]) =>
  `M${points.map(([x, y]) => `${round(x)} ${round(y)}`).join("L")}Z`;

/** The left (`v`) or top (`h`) half of a polygon, reaching a little past the axis to hide the seam. */
function half(points: Point[], axis: "v" | "h"): Point[] {
  const keep = ([x, y]: Point) => 0.3 - (axis === "v" ? x : y);
  const out: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    const kp = keep(p);
    const kq = keep(q);
    if (kp >= 0) out.push(p);
    if (kp >= 0 !== kq >= 0) {
      const t = kp / (kp - kq);
      out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
    }
  }
  return out;
}

const circle = FORMS[0];
const fill = (points: Point[]): AvatarPath => ({ paint: "fill", d: pathData(points) });
/** The form drawn as an outline whose outer edge matches the solid form. */
const outline = (form: Form, turn: number): AvatarPath => ({
  paint: "line",
  d: pathData(place(form, { turn, scale: 1 - (AVATAR_STROKE / 2 + 0.15) / R })),
});
const centerY = (form: Form, turn: number) => (form.centerY ?? 0) * R * (turn === 180 ? -1 : 1);
/** The mirror axis of the form after turning it by `turn`. */
const turnedAxis = (axis: "v" | "h", turn: number) =>
  turn === 90 ? (axis === "v" ? "h" : "v") : axis;

/** Copies of the form placed by a symmetry: mirrored, or turned around the center. */
const copies = (form: Form, placements: Placement[]): AvatarPath[] =>
  placements.map((p) => fill(place(form, p)));
const around = (n: number, distance: number, scale: number, dy = 0): Placement[] =>
  Array.from({ length: n }, (_, k) => {
    const turn = (360 / n) * k;
    const a = (turn * Math.PI) / 180;
    return { x: distance * Math.sin(a), y: -distance * Math.cos(a) + dy, scale, turn };
  });

interface Treatment {
  id: string;
  family: string;
  /** Its silhouette is the arrangement of copies, not the form. */
  copies?: boolean;
  /** Whether it reads at 14px on this form and turn. */
  suits(form: Form, turn: number): boolean;
  draw(form: Form, turn: number): AvatarPath[];
}

const TREATMENTS: Treatment[] = [
  {
    id: "solid",
    family: "solid",
    suits: () => true,
    draw: (f, turn) => [fill(place(f, { turn }))],
  },
  {
    id: "outline",
    family: "line",
    suits: (f) => !!f.hollow,
    draw: (f, turn) => [outline(f, turn)],
  },
  {
    id: "dot",
    family: "line",
    suits: (f) => !!f.hollow && (f.roomy || f === circle),
    draw: (f, turn) => [
      outline(f, turn),
      fill(place(circle, { y: centerY(f, turn), scale: 0.29 })),
    ],
  },
  {
    id: "hole",
    family: "hole",
    suits: (f) => !!f.roomy,
    draw: (f, turn) => {
      const hole = place(circle, { y: centerY(f, turn), scale: f.hollow ? 0.46 : 0.37 });
      return [{ paint: "holes", d: pathData(place(f, { turn })) + pathData(hole) }];
    },
  },
  ...(["v", "h"] as const).map(
    (axis): Treatment => ({
      id: `half-${axis}`,
      family: "half",
      suits: (f, turn) => !!f.hollow && f.axes.includes(turnedAxis(axis, turn)),
      draw: (f, turn) => [outline(f, turn), fill(half(place(f, { turn }), axis))],
    }),
  ),
  {
    id: "pair-side",
    family: "copies",
    copies: true,
    suits: (f, turn) => !!f.simple && turn === 0,
    // Triangles turn to face each other across the mirror.
    draw: (f) => {
      const turn = f.id === "triangle" ? 90 : 0;
      return copies(f, [
        { x: -3.9, scale: 0.46, turn },
        { x: 3.9, scale: 0.46, turn, mirrorX: true },
      ]);
    },
  },
  {
    id: "pair-stack",
    family: "copies",
    copies: true,
    suits: (f, turn) => !!f.simple && turn === 0,
    draw: (f) =>
      copies(f, [
        { y: -3.9, scale: 0.46 },
        { y: 3.9, scale: 0.46, mirrorY: true },
      ]),
  },
  {
    id: "quad",
    family: "copies",
    copies: true,
    suits: (f, turn) => !!f.simple && turn === 0,
    draw: (f) =>
      copies(
        f,
        [-1, 1].flatMap((sy) =>
          [-1, 1].map((sx) => ({
            x: sx * 3.7,
            y: sy * 3.7,
            scale: 0.38,
            mirrorX: sx > 0,
            mirrorY: sy > 0,
          })),
        ),
      ),
  },
  {
    id: "quad-plus",
    family: "copies",
    copies: true,
    suits: (f, turn) => !!f.simple && turn === 0 && f.id !== "triangle",
    draw: (f) => copies(f, around(4, 4.4, 0.36)),
  },
  {
    id: "triad",
    family: "copies",
    copies: true,
    suits: (f, turn) => !!f.simple && turn === 0,
    draw: (f) => copies(f, around(3, 4.1, 0.4, 0.6)),
  },
];

/** Every glyph: each form and turn with each treatment that suits it, in a fixed order. */
export const AVATAR_GLYPHS: readonly AvatarGlyph[] = FORMS.flatMap((form) =>
  form.turns.flatMap((turn) =>
    TREATMENTS.filter((t) => t.suits(form, turn)).map((t) => {
      const name = `${form.id}@${turn}`;
      return {
        name,
        treatment: t.id,
        family: t.family,
        silhouette: t.copies ? `${t.id}` : name,
        paths: t.draw(form, turn),
      };
    }),
  ),
);

/**
 * Hue angles (OKLCH degrees): coral, olive, teal, blue, violet, and rose. Each stays at least 25°
 * from the status hues (error ~20, warning ~80, success ~165) and the indigo accent (275).
 */
export const AVATAR_HUES: readonly number[] = [50, 122, 195, 235, 305, 345];

/** `tint`: a pale tile with a colored glyph. `solid`: a strong tile with a pale glyph. */
export type AvatarPolarity = "tint" | "solid";

/** Number of distinct avatars. */
export const AVATAR_COUNT = AVATAR_GLYPHS.length * AVATAR_HUES.length * 2;

/** A session's avatar: indexes into `AVATAR_GLYPHS` and `AVATAR_HUES`, and a polarity. */
export interface SessionAvatar {
  glyph: number;
  hue: number;
  polarity: AvatarPolarity;
}

/** FNV-1a 32-bit hash of `text`. */
function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** The avatar of the session with `id`; the same id always gives the same avatar. */
export function sessionAvatar(id: string): SessionAvatar {
  let h = fnv1a(id);
  const glyph = h % AVATAR_GLYPHS.length;
  h = Math.floor(h / AVATAR_GLYPHS.length);
  const hue = h % AVATAR_HUES.length;
  h = Math.floor(h / AVATAR_HUES.length);
  return { glyph, hue, polarity: h % 2 ? "solid" : "tint" };
}

/** Weights of the features in `avatarDistance`, most noticeable first. */
const WEIGHT = { hue: 3, polarity: 2, silhouette: 2, family: 1.5, glyph: 0.5 };

/** Largest `avatarDistance`. */
export const AVATAR_MAX_DISTANCE = Object.values(WEIGHT).reduce((a, b) => a + b, 0);

/**
 * How different two avatars look, from 0 (identical) to `AVATAR_MAX_DISTANCE`. Hue counts by its
 * angle around the color wheel, so neighboring hues are closer than opposite ones.
 */
export function avatarDistance(a: SessionAvatar, b: SessionAvatar): number {
  const ga = AVATAR_GLYPHS[a.glyph];
  const gb = AVATAR_GLYPHS[b.glyph];
  const angle = Math.abs(AVATAR_HUES[a.hue] - AVATAR_HUES[b.hue]);
  return (
    (WEIGHT.hue * Math.min(angle, 360 - angle)) / 180 +
    WEIGHT.polarity * Number(a.polarity !== b.polarity) +
    WEIGHT.silhouette * Number(ga.silhouette !== gb.silhouette) +
    WEIGHT.family * Number(ga.family !== gb.family) +
    WEIGHT.glyph * Number(a.glyph !== b.glyph)
  );
}
