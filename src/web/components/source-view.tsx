/**
 * Dual-theme Shiki text/source viewer with optional line numbers, highlights, line selection, and
 * chunked `content-visibility`.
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
import type { HighlightedLine, HighlightToken } from "../../protocol/rest-api.ts";
import { paintCodeMarks } from "../code-mark-highlights.ts";
import { paintCodeTint } from "../code-tints.ts";
import { type CodeRange, type FileMark, sameCodeRange } from "../file-links.ts";
import { fontSize, lineHeight, space, theme } from "../style/theme.stylex.ts";
import { markColorVars } from "./code-mark-badge.tsx";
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
    const style: CSSProperties = cssVars;
    if (tok.fontStyle && tok.fontStyle & 1) style.fontStyle = "italic";
    if (tok.fontStyle && tok.fontStyle & 2) style.fontWeight = 600;
    return (
      <span key={start} data-shiki-token="" style={style}>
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
  highlightStart?: number;
  highlightEnd?: number;
  autoScrollToHighlight?: boolean;
  showLineNumbers?: boolean;
  /** Wrap long lines at the view's edge instead of scrolling sideways. */
  wrap?: boolean;
  /** Lines or characters the reader selected, shown with a selection tint. */
  selection?: CodeRange | null;
  /** Called when the reader clicks, shift-clicks, or drags over line numbers. */
  onSelectLines?: (range: LineRange) => void;
  /** Each new value scrolls to the highlighted lines again. */
  revealKey?: unknown;
  /** Numbered places, shown in a column before the line numbers; an empty list keeps the column. */
  marks?: readonly FileMark[];
  /** The place the reader points at elsewhere, such as a hovered code link, shown with a soft tint. */
  hoverRange?: CodeRange | null;
  /** Marks drawn solid: the place the view was opened at, or the places of a walkthrough step. */
  activeRanges?: readonly CodeRange[];
  /** Fade the marks not in `activeRanges`, while a walkthrough step points at its own place. */
  fadeInactive?: boolean;
  /** Called when the reader picks one of several marks starting on a line. */
  onOpenMark?: (mark: FileMark) => void;
}

const inRange = (line: number, range: LineRange | null | undefined) =>
  !!range && line >= range.startLine && line <= range.endLine;

export const SourceView = memo(function SourceView({
  lines,
  highlightStart,
  highlightEnd,
  autoScrollToHighlight = false,
  showLineNumbers = true,
  wrap = false,
  selection,
  onSelectLines,
  revealKey,
  marks,
  hoverRange,
  activeRanges,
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

  // The mark pointed at is drawn solid alone; otherwise the active ones are.
  const isActiveRange = (m: CodeRange) => !!activeRanges?.some((r) => sameCodeRange(m, r));
  const isActiveMark = (m: FileMark) =>
    pointRange ? sameCodeRange(m, pointRange) : isActiveRange(m);

  // Underline the characters of marks with columns.
  // biome-ignore lint/correctness/useExhaustiveDependencies: isActiveMark derives from the ranges listed
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !marks?.length) return;
    return paintCodeMarks(root, marks, isActiveMark);
  }, [marks, lines, pointRange, activeRanges]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: new lines replace the text the tint covers
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !selection) return;
    return paintCodeTint(root, [selection], "selection");
  }, [selection, lines]);

  // An opened place with columns that no mark draws, such as a quote reopened from its chip.
  // biome-ignore lint/correctness/useExhaustiveDependencies: new lines replace the text the tint covers
  useLayoutEffect(() => {
    const root = rootRef.current;
    const loose = activeRanges?.filter((r) => !marks?.some((m) => sameCodeRange(m, r)));
    if (!root || !loose?.length) return;
    return paintCodeTint(root, loose, "place");
  }, [activeRanges, marks, lines]);

  useEffect(() => {
    if (!autoScrollToHighlight || highlightStart === undefined || lines.length === 0) return;
    firstHighlightRef.current?.scrollIntoView({ block: "center" });
  }, [autoScrollToHighlight, highlightStart, lines.length]);

  useEffect(() => {
    if (revealKey === undefined || highlightStart === undefined) return;
    firstHighlightRef.current?.scrollIntoView({ block: "center" });
  }, [revealKey, highlightStart]);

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

  const hiEnd = highlightEnd ?? highlightStart;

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
    <div ref={rootRef} {...stylex.props(styles.root)}>
      {chunks.map((chunk) => {
        const chunkKey = chunk[0]?.lineNumber ?? 0;
        const useContentVis = lines.length > CHUNK_SIZE * 2;
        return (
          <div
            key={chunkKey}
            {...stylex.props(styles.chunk, useContentVis && styles.chunkVirtualized)}
          >
            {chunk.map((line) => {
              const n = line.lineNumber;
              const highlighted =
                highlightStart !== undefined &&
                hiEnd !== undefined &&
                n >= highlightStart &&
                n <= hiEnd;
              const selected = inRange(n, selection);
              const starting = marksByLine.get(n) ?? NO_MARKS;
              // The bar segment drawn on this row: an active mark's bar wins over others.
              const covering = marks?.filter((m) => m.endLine > m.startLine && inRange(n, m));
              const barMark = covering?.find(isActiveMark) ?? covering?.[0];
              return (
                <SourceRow
                  key={n}
                  line={line}
                  rowRef={highlighted && n === highlightStart ? firstHighlightRef : undefined}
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
  return (
    <div
      ref={rowRef}
      data-line={n}
      data-highlighted={highlighted ? "" : undefined}
      {...stylex.props(
        styles.row,
        wrap && styles.rowWrapped,
        !showLineNumbers && styles.rowNoGutter,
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
          onPointerDown={selectable ? (ev) => onGutterDown(ev, n) : undefined}
          {...stylex.props(
            styles.gutter,
            selectable && styles.gutterSelectable,
            highlighted && styles.gutterHighlighted,
            selected && styles.gutterSelected,
          )}
        >
          {n}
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
    overflowX: "auto",
    paddingBlock: space.xs,
  },
  chunk: {
    display: "flex",
    flexDirection: "column",
  },
  chunkVirtualized: {
    contentVisibility: "auto",
    containIntrinsicSize: "auto 1000px",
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
