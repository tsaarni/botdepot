/**
 * The look of every diagram in one place: colors, fonts, line weights and dashes, mark sizes,
 * and each layout's default spacing, in SVG units. Change a value here to restyle all figures.
 * A `Paint` (colors, weights, dashes) can also be given per render, as the server does with the
 * app's light and dark themes; `lightPaint` is the default, and a unit test keeps it equal to
 * the app's light theme.
 * A document's own options (`gap`, `rowHeight`, ...) still override the spacing defaults, and a
 * shape's padding and least size are in the shape table in `shapes.ts`.
 */

/** The app theme's color roles that a diagram paints with. */
export const colorTokens = [
  "accent",
  "accentSurface",
  "border",
  "borderControl",
  "borderStrong",
  "canvas",
  "category1",
  "category1Surface",
  "category2",
  "category2Surface",
  "category3",
  "category3Surface",
  "category4",
  "category4Surface",
  "codeComment",
  "codeConstant",
  "codeFunction",
  "codeKeyword",
  "codeString",
  "codeTag",
  "codeText",
  "codeType",
  "diagramShade",
  "error",
  "errorSurface",
  "success",
  "surface",
  "surfaceHover",
  "surfaceRaised",
  "text",
  "textBody",
  "textMuted",
  "warning",
  "warningSurface",
] as const;

/** Theme colors by token name. */
export type Colors = Record<string, string>;

/** The light theme's colors. */
export const lightColors: Colors = {
  text: "#11141b",
  textBody: "#2b313d",
  textMuted: "#4f5868",
  canvas: "#ffffff",
  surface: "#f5f6f8",
  surfaceRaised: "#eceef2",
  surfaceHover: "#e4e7ec",
  diagramShade: "#0000001a",
  borderControl: "#767f90",
  borderStrong: "#868e9c",
  border: "#c9ced8",
  accent: "#3d4fd6",
  accentSurface: "#ccd3f7",
  warning: "#7a4f00",
  warningSurface: "#ecd59f",
  category1: "#a36e00",
  category1Surface: "#e2d7bf",
  category2: "#2173bf",
  category2Surface: "#c8daec",
  category3: "#ba0a53",
  category3Surface: "#ecd0de",
  category4: "#6e1a94",
  category4Surface: "#dfd3e8",
};

export const fonts = {
  sans: '"Inter Variable", sans-serif',
  mono: '"JetBrains Mono Variable", "SFMono-Regular", Menlo, monospace',
  label: { size: 13.5, weight: 600 },
  small: { size: 12, weight: 400 },
  edge: { size: 12, weight: 500 },
  tab: { size: 11, weight: 600 },
  /** Ruler and axis numbers, drawn muted. */
  tick: { size: 11, weight: 400 },
  /** Chart legend names and threshold labels. */
  legend: { size: 12, weight: 600 },
  lineHeight: 1.38,
};

/** What a render paints with, named as the app theme names them. */
export interface Paint {
  colors: Colors;
  stroke: {
    /** Fragments, dividers, lifelines, rules, and record rules. */
    hairline: number;
    /** Outlines, edges, detail lines, and chips. */
    line: number;
    /** Outlines and lines in the accent role. */
    strong: number;
  };
  /** Dash patterns, as `stroke-dasharray`. */
  dash: {
    /** Dashed edges, external shapes, enclosures, dividers, waiting spans. */
    dashed: string;
    /** Lifelines, axis ticks, ready spans. */
    dotted: string;
  };
}

/** The default paint: the app's light theme. */
export const lightPaint: Paint = {
  colors: lightColors,
  stroke: { hairline: 1, line: 1.5, strong: 2 },
  dash: { dashed: "5 4", dotted: "2 3" },
};

/** Line weights that themes leave alone. */
export const markStroke = {
  /** The surface-colored ring around dots, pins, and badges. */
  ring: 2,
  /** The background-colored outline that keeps text readable over lines. */
  halo: 5,
  badgeMark: 1.8,
};

/** The size of the square grid icons are drawn on, as in their `viewBox`. */
export const iconGrid = 24;

/** Corner radii. */
export const corner = { shape: 6, enclosure: 10, fragment: 4, mark: 3 };

/** The warning badge's radius; a pin is one unit larger. */
export const badgeR = 7;

/** Room around the figure, and the legend row below it. */
export const page = { margin: 16, legendRow: 28 };

/**
 * The clear space between a label's text box, as tall as its font size, and a line, an edge, or
 * other text beside it.
 */
export const textGap = 5;

/** How far past its font size a text line reaches in a figure's bounds, above and below. */
export const textBleed = 2;

/** The widest figure a chat shows at full size, in units. */
export const readingWidth = 926;

/** An enclosure's title chip: it straddles the top edge, inset from the left corner. */
export const chip = { h: 20, padX: 8, inset: 14, gap: 4 };

/** A fragment's operator tab in its top-left corner. */
export const tab = { padX: 8, h: 19, slant: 6, textY: 10 };

/** Each layout's spacing. Values a document can set are named as the option. */
export const layout = {
  grid: {
    /** `gap`: [across, down]. */
    gap: [88, 48] as [number, number],
    /** An enclosure's padding around its members. */
    enclosurePad: 20,
    /** From the contents of an enclosure to a line around them inside it: an arrowhead fits. */
    laneRoom: 26,
    /** A fragment-style group's tab row. */
    frameTitle: 24,
    /** Room beside an edge label when a gap widens to fit it. */
    labelPad: 28,
    /** How far outside a grid its outer routing channels run. */
    outerChannel: 32,
  },
  shape: {
    icon: { left: 18, above: 30, gap: 8 },
    /** The offset of each replica in a stack. */
    stack: 5,
    /** A queue's end caps, and a cylinder's extra height for its caps. */
    cap: 7,
    /** How far a timeline span stays in from its times, so neighbors stay apart. */
    spanInset: 1.5,
    /** An io shape's slant. */
    slant: 14,
    /** A doc's wavy bottom. */
    wave: 5,
    /** A note's folded corner. */
    fold: 10,
  },
  sequence: {
    /** `gap`: between participants. */
    gap: 40,
    /** `rowHeight`: between messages. */
    rowHeight: 44,
    /** An activation bar's width. */
    barW: 10,
    /** How far a self call loops out. */
    selfW: 30,
    /** A fragment's padding around what it holds. */
    fragPad: 14,
    /** A fragment's tab row. */
    tabRow: 26,
  },
  timeline: {
    /** The figure's time axis width when `scale` is unset. */
    width: 600,
    /** `laneHeight`, for a lane without events, and with them. */
    laneHeight: 56,
    eventLaneHeight: 64,
    /** Room right of the lane headers. */
    headPad: 16,
    /** A span's or value's height. */
    barH: 24,
    /** The least room between axis ticks, for picking `step`. */
    tickMin: 44,
    /** The band above the lanes with the tick labels; tick lines start `tickTop` into it. */
    axisH: 28,
    tickTop: 20,
    /** Text inset in a span, and in a value. */
    spanPad: 9,
    valuePad: 12,
    /** A lane group heading's row. */
    headingH: 24,
  },
  tree: {
    /** `gap`: between siblings, and between rows of an `indent` tree. */
    gap: 24,
    indentGap: 8,
    /** `levelGap`: between levels. */
    levelGap: 48,
    /** How far each level of an `indent` tree steps in. */
    indentStep: 32,
  },
  chart: {
    /** `width`: the whole chart, its tick labels and end labels included. */
    width: 860,
    /** A panel's plot height when it is alone, and when panels stack. */
    height: 200,
    panelHeight: 120,
    /** The gap between panels. Legend rows and labels keep `textGap` from what they sit by. */
    panelGap: 36,
    /** The gap from a panel's title to its top y tick label, and from the strip of ranges to the first panel. */
    titleGap: 12,
    stripGap: 16,
    /** A range's bar in the strip above the panels, and the most rows the strip takes. */
    stripBar: 5,
    stripRows: 3,
    /** The x axis row under the last panel, and the tick mark into it. */
    axisH: 26,
    tickLen: 4,
    /** The least room between y ticks, and between x ticks. */
    yTickGap: 36,
    xTickGap: 90,
    /** Room between the plot and its y tick labels. */
    labelPad: 8,
    /** The share of each x value's slot that its bars fill, and the widest one bar gets. */
    barFill: 0.72,
    barMax: 24,
    /** The gap in the background color between grouped bars and between stacked segments. */
    barGap: 2,
    /** Past this many series with an accent among them, the legend names only the colored ones. */
    legendNamed: 6,
    /**
     * The title row: the gap from the title to the legend; a legend swatch's width, and the
     * square of a bar or band within it; the gap between legend entries.
     */
    legendGap: 14,
    swatch: 14,
    square: 10,
    legendItemGap: 16,
    /** How much narrower than its slot a category name must be to fit. */
    nameInset: 6,
    /**
     * The room for a bar's value label: its slot less `valueInset` for a lone bar, or the bar's
     * width plus `valueOverhang` for grouped bars.
     */
    valueInset: 8,
    valueOverhang: 6,
    /** How strongly fills show: areas and bands in a palette tone or role, and muted ones. */
    fillOpacity: 0.75,
    mutedFillOpacity: 0.3,
    /** How strongly a range shades the plot behind the data. */
    rangeOpacity: 0.55,
  },
  record: {
    pad: { x: 10, y: 6 },
    rowH: 26,
    /** Between table columns. */
    colGap: 16,
    titleH: 34,
    rulerH: 18,
    /** A left ruler's gutter. */
    gutterW: 30,
  },
};

/**
 * Charts' color order and data limits. Series without a role or category take the palette tones
 * (`category1`..`category4`) in `tones` order. A tone that looks like a role color in view goes
 * last, `lookalikes` says which: the accent's indigo is near the blue and, in dark, the purple;
 * the warning of thresholds is near the amber.
 */
export const chartPalette = {
  tones: [2, 1, 3, 4],
  lookalikes: { accent: [2, 4], warning: [1] } as Record<string, number[]>,
};

/** How much data a chart takes: tables and their rows, bars, and when lines are thinned. */
export const chartLimits = {
  rows: 50000,
  tables: 8,
  bars: 200,
  /** Past `thinFrom` x values, series are thinned to at most `thinTo`, each keeping `minPicks`. */
  thinFrom: 1000,
  thinTo: 800,
  minPicks: 20,
};
