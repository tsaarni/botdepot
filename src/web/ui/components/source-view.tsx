/**
 * Dual-theme Shiki text/source viewer with optional line numbers, highlights, line selection, and
 * chunked `content-visibility`. It does not scroll: unwrapped, it is as wide as its longest line, so
 * the container scrolls it both ways and shows the horizontal scrollbar at its own bottom edge.
 */
import * as stylex from "@stylexjs/stylex";
import {
  type CSSProperties,
  memo,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { HighlightedLine, HighlightToken } from "../../../protocol/rest-api.ts";
import { fontSize, fontWeight, lineHeight, space, theme } from "../../base/style/theme.stylex.ts";
import { type CodeRange, type FileMark, sameCodeRange } from "../../data/files/file-links.ts";
import { paintCodeHighlights } from "./code-highlights.ts";
import { markColorVars } from "./mark-kinds.ts";
import { QuietMark } from "./quiet-mark.tsx";

const CHUNK_SIZE = 50;

export function renderTokens(tokens: HighlightToken[]) {
  if (tokens.length === 0) return "\u00A0";
  let offset = 0;
  return tokens.map((tok) => {
    const start = offset;
    offset += tok.content.length;
    const cssVars: Record<string, string> = {};
    if (tok.dark) cssVars["--sd"] = tok.dark;
    if (tok.light) cssVars["--sl"] = tok.light;
    // A changed word takes its line's color over the syntax color, so even one character shows.
    if (tok.change) {
      cssVars["--sd"] = cssVars["--sl"] = tok.change === "add" ? theme.success : theme.error;
    }
    const style: CSSProperties = cssVars;
    if (tok.fontStyle && tok.fontStyle & 1) style.fontStyle = "italic";
    if (tok.fontStyle && tok.fontStyle & 2) style.fontWeight = 600;
    const changed = stylex.props(
      tok.change === "add" && styles.wordAdded,
      tok.change === "remove" && styles.wordRemoved,
    );
    return (
      <span key={start} data-shiki-token="" className={changed.className} style={style}>
        {tok.content}
      </span>
    );
  });
}

/** An inclusive, 1-based range of lines; `startLine <= endLine`. */
export interface LineRange {
  startLine: number;
  endLine: number;
}

function orderedRange(a: number, b: number): LineRange {
  return { startLine: Math.min(a, b), endLine: Math.max(a, b) };
}

export interface SourceViewProps {
  lines: HighlightedLine[];
  /**
   * The place the view was opened at: its rows are tinted (unless it covers every line), its
   * characters underlined, and a mark on exactly that range drawn solid.
   */
  place?: CodeRange | null;
  showLineNumbers?: boolean;
  /** Wrap long lines at the view's edge; otherwise the container must scroll sideways. */
  wrap?: boolean;
  /** Lines or characters the reader selected, shown with a selection tint. */
  selection?: CodeRange | null;
  /** Called when the reader clicks, shift-clicks, or drags over line numbers. */
  onSelectLines?: (range: LineRange) => void;
  /** Scrolls to `place` when set, and again for each new value; unset never scrolls. */
  revealKey?: unknown;
  /** Numbered places, shown in a column before the line numbers; an empty list keeps the column. */
  marks?: readonly FileMark[];
  /** The place the reader points at elsewhere, such as a hovered code link, shown with a soft tint. */
  hoverRange?: CodeRange | null;
  /** Fade the marks other than the one at `place`, while it shows a walkthrough's current stop. */
  fadeInactive?: boolean;
  /** Called when the reader picks one of several marks starting on a line. */
  onOpenMark?: (mark: FileMark) => void;
}

const inRange = (line: number, range: LineRange | null | undefined) =>
  !!range && line >= range.startLine && line <= range.endLine;

export const SourceView = memo(function SourceView({
  lines,
  place,
  showLineNumbers = true,
  wrap = false,
  selection,
  onSelectLines,
  revealKey,
  marks,
  hoverRange,
  fadeInactive = false,
  onOpenMark,
}: SourceViewProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  // A mark the reader points at in a line's mark row; it stands in for the hovered code link.
  const [preview, setPreview] = useState<FileMark | null>(null);
  // A preview left over from another set of marks, when the row unmounted under the pointer.
  const pointRange = (preview && marks?.includes(preview) ? preview : null) ?? hoverRange;
  const firstHighlightRef = useRef<HTMLDivElement>(null);

  const chunks = useMemo(() => {
    const out: HighlightedLine[][] = [];
    for (let i = 0; i < lines.length; i += CHUNK_SIZE) {
      out.push(lines.slice(i, i + CHUNK_SIZE));
    }
    return out;
  }, [lines]);

  // A place covering every line tints no rows.
  const lastLine = lines.findLast((line) => line.lineNumber > 0)?.lineNumber;
  // A diff view shows a sign column on every row, so the code stays aligned.
  const isDiff = useMemo(() => lines.some((line) => line.change), [lines]);
  const rowPlace =
    place && !(lastLine !== undefined && place.startLine <= 1 && place.endLine >= lastLine)
      ? place
      : null;

  // The mark pointed at is drawn solid alone; otherwise the one at `place` is.
  const isActiveRange = (m: CodeRange) => !!place && sameCodeRange(m, place);
  const isActiveMark = (m: FileMark) =>
    pointRange ? sameCodeRange(m, pointRange) : isActiveRange(m);

  // Characters: marks underlined by kind, the selection, and an opened place no mark draws.
  // biome-ignore lint/correctness/useExhaustiveDependencies: isActiveMark derives from the ranges listed; new lines replace the text
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    return paintCodeHighlights(root, [
      ...(marks ?? []).map((m) => ({
        range: m,
        style: { kind: m.kind, active: isActiveMark(m) },
      })),
      ...(selection ? [{ range: selection, style: "selection" as const }] : []),
      ...(place && !marks?.some((m) => sameCodeRange(m, place))
        ? [{ range: place, style: "place" as const }]
        : []),
    ]);
  }, [marks, lines, pointRange, place, selection]);

  const placeStart = rowPlace?.startLine;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new revealKey or new lines scroll again
  useEffect(() => {
    if (revealKey === undefined || placeStart === undefined) return;
    firstHighlightRef.current?.scrollIntoView({ block: "center" });
  }, [revealKey, placeStart, lines.length]);

  // Click selects a line, shift-click extends from the current selection, and dragging over
  // the gutter extends to the line under the pointer.
  const startGutterSelect = (ev: ReactPointerEvent, lineNumber: number) => {
    if (!onSelectLines || ev.button !== 0) return;
    ev.preventDefault();
    window.getSelection()?.removeAllRanges();
    const anchor = ev.shiftKey && selection ? selection.startLine : lineNumber;
    onSelectLines(orderedRange(anchor, lineNumber));
    let last = lineNumber;
    const onMove = (moveEv: PointerEvent) => {
      const row = document
        .elementFromPoint(moveEv.clientX, moveEv.clientY)
        ?.closest<HTMLElement>("[data-line]");
      const line = row && rootRef.current?.contains(row) ? Number(row.dataset.line) : last;
      if (line === last) return;
      last = line;
      onSelectLines(orderedRange(anchor, line));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // Rows are memoized, so they get stable handlers that call the latest ones.
  const latest = useRef({ startGutterSelect, onOpenMark });
  useLayoutEffect(() => {
    latest.current = { startGutterSelect, onOpenMark };
  });
  const onGutterDown = useCallback(
    (ev: ReactPointerEvent, lineNumber: number) => latest.current.startGutterSelect(ev, lineNumber),
    [],
  );
  const openMark = useCallback((mark: FileMark) => latest.current.onOpenMark?.(mark), []);
  const marksByLine = useMemo(() => {
    const out = new Map<number, FileMark[]>();
    for (const m of marks ?? []) out.set(m.startLine, [...(out.get(m.startLine) ?? []), m]);
    return out;
  }, [marks]);

  return (
    <div ref={rootRef} {...stylex.props(styles.root, !wrap && styles.rootUnwrapped)}>
      {chunks.map((chunk, chunkIndex) => {
        // Removed lines in a diff all have line number 0, so chunks go by position.
        const chunkKey = chunkIndex;
        const useContentVis = lines.length > CHUNK_SIZE * 2;
        return (
          <div
            key={chunkKey}
            {...stylex.props(styles.chunk, useContentVis && styles.chunkVirtualized)}
          >
            {chunk.map((line) => {
              const n = line.lineNumber;
              const highlighted = inRange(n, rowPlace);
              const selected = inRange(n, selection);
              const starting = marksByLine.get(n) ?? NO_MARKS;
              // The bar segment drawn on this row: an active mark's bar wins over others.
              const covering = marks?.filter((m) => m.endLine > m.startLine && inRange(n, m));
              const barMark = covering?.find(isActiveMark) ?? covering?.[0];
              return (
                <SourceRow
                  key={n || `removed-${line.oldLineNumber}`}
                  line={line}
                  diffSign={isDiff}
                  rowRef={highlighted && n === placeStart ? firstHighlightRef : undefined}
                  highlighted={highlighted}
                  hovered={inRange(n, pointRange)}
                  selected={selected}
                  // Characters are tinted by a highlight; only whole selected lines tint the row.
                  rowSelected={selected && selection?.startColumn === undefined}
                  wrap={wrap}
                  showLineNumbers={showLineNumbers}
                  selectable={!!onSelectLines}
                  markColumn={!!marks}
                  starting={starting}
                  activeStart={starting.find(isActiveMark)}
                  barMark={barMark}
                  barActive={!!barMark && isActiveMark(barMark)}
                  // While a walkthrough step points at its own places, the other marks step back.
                  faded={
                    fadeInactive &&
                    (starting.length > 0 || !!barMark) &&
                    !starting.some(isActiveRange) &&
                    !(barMark && isActiveRange(barMark))
                  }
                  onGutterDown={onGutterDown}
                  onPreview={setPreview}
                  onOpenMark={openMark}
                />
              );
            })}
          </div>
        );
      })}
    </div>
  );
});

const NO_MARKS: readonly FileMark[] = [];

interface SourceRowProps {
  line: HighlightedLine;
  /** Show a `+` or `−` column for added and removed lines, as in a diff. */
  diffSign: boolean;
  rowRef?: Ref<HTMLDivElement>;
  highlighted: boolean;
  hovered: boolean;
  selected: boolean;
  rowSelected: boolean;
  wrap: boolean;
  showLineNumbers: boolean;
  selectable: boolean;
  markColumn: boolean;
  starting: readonly FileMark[];
  activeStart?: FileMark;
  barMark?: FileMark;
  barActive: boolean;
  faded: boolean;
  onGutterDown: (ev: ReactPointerEvent, lineNumber: number) => void;
  onPreview: (mark: FileMark | null) => void;
  onOpenMark: (mark: FileMark) => void;
}

/** One line; memoized on plain values so a new highlight or mark re-renders only the rows it changes. */
const SourceRow = memo(function SourceRow({
  line,
  diffSign,
  rowRef,
  highlighted,
  hovered,
  selected,
  rowSelected,
  wrap,
  showLineNumbers,
  selectable,
  markColumn,
  starting,
  activeStart,
  barMark,
  barActive,
  faded,
  onGutterDown,
  onPreview,
  onOpenMark,
}: SourceRowProps) {
  const n = line.lineNumber;
  // A removed line between the newer lines has no number there: no place, selection, or quote.
  const numbered = n > 0;
  return (
    <div
      ref={rowRef}
      data-line={numbered ? n : undefined}
      data-change={line.change}
      data-highlighted={highlighted ? "" : undefined}
      {...stylex.props(
        styles.row,
        wrap && styles.rowWrapped,
        !showLineNumbers && styles.rowNoGutter,
        line.change === "add" && styles.rowAdded,
        line.change === "remove" && styles.rowRemoved,
        highlighted && styles.rowHighlighted,
        hovered && styles.rowHovered,
        rowSelected && styles.rowSelected,
      )}
    >
      {markColumn && (
        <span
          style={barMark ? markColorVars(barMark.kind) : undefined}
          {...stylex.props(
            styles.markCell,
            faded && styles.markCellFaded,
            barMark && styles.markBar,
            barMark?.startLine === n && styles.markBarStart,
            barMark?.endLine === n && styles.markBarEnd,
            barActive && styles.markBarActive,
          )}
        >
          {starting.length > 0 && (
            <QuietMark
              starting={starting}
              active={activeStart}
              onPreview={onPreview}
              onOpen={onOpenMark}
            />
          )}
        </span>
      )}
      {showLineNumbers && (
        <span
          aria-hidden="true"
          data-line-gutter=""
          onPointerDown={selectable && numbered ? (ev) => onGutterDown(ev, n) : undefined}
          {...stylex.props(
            styles.gutter,
            selectable && numbered && styles.gutterSelectable,
            highlighted && styles.gutterHighlighted,
            selected && styles.gutterSelected,
          )}
        >
          {numbered ? n : ""}
        </span>
      )}
      {diffSign && (
        <span
          aria-hidden="true"
          {...stylex.props(
            styles.sign,
            line.change === "add" && styles.signAdded,
            line.change === "remove" && styles.signRemoved,
          )}
        >
          {line.change === "add" ? "+" : line.change === "remove" ? "−" : ""}
        </span>
      )}
      <span data-line-code="" {...stylex.props(styles.code, wrap && styles.codeWrapped)}>
        {renderTokens(line.tokens)}
      </span>
    </div>
  );
});

const styles = stylex.create({
  root: {
    position: "relative",
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
    paddingBlock: space.xs,
  },
  // Every row as wide as the longest, so row tints reach the end of a scrolled line.
  rootUnwrapped: {
    width: "max-content",
    minWidth: "100%",
  },
  chunk: {
    display: "flex",
    flexDirection: "column",
  },
  chunkVirtualized: {
    contentVisibility: "auto",
    // A skipped chunk adds no width until it has been drawn, then the width it had.
    containIntrinsicWidth: "auto 0px",
    containIntrinsicHeight: "auto 1000px",
  },
  row: {
    display: "flex",
    minWidth: "fit-content",
    paddingInlineEnd: space.md,
  },
  rowWrapped: {
    minWidth: 0,
  },
  rowNoGutter: {
    paddingInlineStart: space.md,
  },
  // Lines a link points to stay quiet; the reader's own selection uses the page's text
  // selection color so it stands out over them.
  rowHighlighted: {
    backgroundColor: `color-mix(in srgb, ${theme.accent} 10%, transparent)`,
  },
  rowHovered: {
    backgroundColor: `color-mix(in srgb, ${theme.accent} 14%, transparent)`,
  },
  // A slim rounded bar down a multi-line mark's lines, starting under its badge, so the
  // number and its range read as one bracket.
  markCell: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    // Wide enough for a stacked badge, and fixed so the code never shifts between mark sets.
    width: 32,
    flexShrink: 0,
    // Raised while hovered so a line's open mark row covers the rows around it.
    zIndex: { default: 0, ":hover": 2 },
  },
  markBar: {
    "::before": {
      content: '""',
      position: "absolute",
      top: 0,
      bottom: 0,
      left: "50%",
      width: 2,
      marginLeft: -1,
      backgroundColor: "color-mix(in srgb, var(--mark) 35%, transparent)",
      zIndex: -1,
    },
  },
  markBarStart: {
    "::before": {
      top: "calc(50% + 10px)",
      borderTopLeftRadius: 1,
      borderTopRightRadius: 1,
    },
  },
  markBarEnd: {
    "::before": {
      bottom: 3,
      borderBottomLeftRadius: 1,
      borderBottomRightRadius: 1,
    },
  },
  markCellFaded: {
    opacity: 0.35,
  },
  markBarActive: {
    "::before": {
      backgroundColor: "var(--mark)",
    },
  },
  rowAdded: {
    backgroundColor: `color-mix(in srgb, ${theme.success} 10%, transparent)`,
  },
  rowRemoved: {
    backgroundColor: `color-mix(in srgb, ${theme.error} 10%, transparent)`,
  },
  /** A word that changed within a changed line: stronger than the row's tint. */
  wordAdded: {
    backgroundColor: `color-mix(in srgb, ${theme.success} 16%, transparent)`,
    borderRadius: 2,
    fontWeight: fontWeight.semibold,
  },
  wordRemoved: {
    backgroundColor: `color-mix(in srgb, ${theme.error} 16%, transparent)`,
    borderRadius: 2,
    fontWeight: fontWeight.semibold,
  },
  sign: {
    width: 16,
    textAlign: "center",
    userSelect: "none",
    flexShrink: 0,
    color: theme.textMuted,
  },
  signAdded: {
    color: theme.success,
  },
  signRemoved: {
    color: theme.error,
  },
  rowSelected: {
    backgroundColor: `color-mix(in srgb, ${theme.accent} 35%, ${theme.canvas})`,
  },
  gutter: {
    width: 48,
    paddingInlineEnd: space.md,
    textAlign: "right",
    color: theme.textMuted,
    opacity: 0.65,
    userSelect: "none",
    flexShrink: 0,
  },
  gutterSelectable: {
    cursor: "pointer",
    color: { default: theme.textMuted, ":hover": theme.text },
  },
  gutterSelected: {
    color: theme.text,
    opacity: 1,
  },
  gutterHighlighted: {
    color: theme.accentStrong,
    opacity: 1,
  },
  code: {
    whiteSpace: "pre",
    color: theme.textBody,
  },
  codeWrapped: {
    flexGrow: 1,
    minWidth: 0,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
});
