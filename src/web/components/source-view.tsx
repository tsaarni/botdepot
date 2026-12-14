/**
 * Dual-theme Shiki text/source viewer with optional line numbers, highlights, line selection, and
 * chunked `content-visibility`.
 */
import * as stylex from "@stylexjs/stylex";
import {
  type CSSProperties,
  memo,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { HighlightedLine, HighlightToken } from "../../protocol/rest-api.ts";
import { columnRange, paintCodeMarks } from "../code-mark-highlights.ts";
import { paintCodeTint } from "../code-tints.ts";
import { type CodeRange, type FileMark, sameCodeRange } from "../file-links.ts";
import { fontSize, lineHeight, space, theme } from "../style/theme.stylex.ts";
import { CodeMarkBadge, markColorVars } from "./code-mark-badge.tsx";
import { CodeMarkGroup } from "./code-mark-group.tsx";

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

const FLASH_MS = 1200;
/** The floating badge's height and its gap from the marked characters, in px. */
const FLOAT_SIZE = 18;
const FLOAT_GAP = 1;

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
  /** Each new value scrolls to the highlighted lines again and flashes them. */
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

/** Where an active character mark's number floats, in px inside the view's content. */
interface FloatingMark {
  mark: FileMark;
  left: number;
  top: number;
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
  const [floating, setFloating] = useState<FloatingMark[]>([]);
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

  // Underline the characters of marks with columns, and float each solid one's number above its
  // first character.
  // biome-ignore lint/correctness/useExhaustiveDependencies: isActiveMark derives from the ranges listed
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !marks?.length) {
      setFloating([]);
      return;
    }
    const cleanup = paintCodeMarks(root, marks, isActiveMark);
    const rootBox = root.getBoundingClientRect();
    setFloating(
      marks.flatMap((mark) => {
        const box =
          mark.startColumn !== undefined &&
          isActiveMark(mark) &&
          columnRange(root, mark)?.getClientRects()[0];
        if (!box) return [];
        const above = box.top - rootBox.top + root.scrollTop - FLOAT_SIZE - FLOAT_GAP;
        return [
          {
            mark,
            left: box.left - rootBox.left + root.scrollLeft,
            // On the line above the characters, or below them when the first line has no room.
            top: above >= 0 ? above : box.bottom - rootBox.top + root.scrollTop + FLOAT_GAP,
          },
        ];
      }),
    );
    return cleanup;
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

  // Restart the flash animation on the highlighted rows each time the reveal key changes.
  useEffect(() => {
    const root = rootRef.current;
    if (revealKey === undefined || highlightStart === undefined || !root) return;
    firstHighlightRef.current?.scrollIntoView({ block: "center" });
    const classes = stylex.props(styles.rowFlash).className?.split(" ").filter(Boolean) ?? [];
    const rows = [...root.querySelectorAll<HTMLElement>("[data-highlighted]")];
    for (const row of rows) row.classList.remove(...classes);
    void root.offsetWidth;
    for (const row of rows) row.classList.add(...classes);
    const timer = window.setTimeout(() => {
      for (const row of rows) row.classList.remove(...classes);
    }, FLASH_MS);
    return () => window.clearTimeout(timer);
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
              const isHighlighted =
                highlightStart !== undefined &&
                hiEnd !== undefined &&
                line.lineNumber >= highlightStart &&
                line.lineNumber <= hiEnd;
              const isFirstHighlight = isHighlighted && line.lineNumber === highlightStart;
              const isSelected = inRange(line.lineNumber, selection);
              // Characters are tinted by a highlight; only whole selected lines tint the row.
              const isRowSelected = isSelected && selection?.startColumn === undefined;
              const isHovered = inRange(line.lineNumber, pointRange);
              const starting = marks?.filter((m) => m.startLine === line.lineNumber) ?? [];
              // The bar segment drawn on this row: an active mark's bar wins over others.
              const covering = marks?.filter(
                (m) => m.endLine > m.startLine && inRange(line.lineNumber, m),
              );
              const barMark = covering?.find(isActiveMark) ?? covering?.[0];
              // While a walkthrough step points at its own places, the other marks step back.
              const faded =
                fadeInactive &&
                (starting.length > 0 || !!barMark) &&
                !starting.some(isActiveRange) &&
                !(barMark && isActiveRange(barMark));
              return (
                <div
                  key={line.lineNumber}
                  ref={isFirstHighlight ? firstHighlightRef : undefined}
                  data-line={line.lineNumber}
                  data-highlighted={isHighlighted ? "" : undefined}
                  {...stylex.props(
                    styles.row,
                    wrap && styles.rowWrapped,
                    !showLineNumbers && styles.rowNoGutter,
                    isHighlighted && styles.rowHighlighted,
                    isHovered && styles.rowHovered,
                    isRowSelected && styles.rowSelected,
                  )}
                >
                  {marks && (
                    <span
                      style={barMark ? markColorVars(barMark.kind) : undefined}
                      {...stylex.props(
                        styles.markCell,
                        faded && styles.markCellFaded,
                        barMark && styles.markBar,
                        barMark?.startLine === line.lineNumber && styles.markBarStart,
                        barMark?.endLine === line.lineNumber && styles.markBarEnd,
                        barMark && isActiveMark(barMark) && styles.markBarActive,
                      )}
                    >
                      {starting.length > 1 ? (
                        <CodeMarkGroup
                          marks={starting}
                          isActive={isActiveMark}
                          onPreview={setPreview}
                          onOpen={onOpenMark}
                        />
                      ) : (
                        starting[0] && (
                          <CodeMarkBadge
                            number={starting[0].number}
                            kind={starting[0].kind}
                            active={isActiveMark(starting[0])}
                          />
                        )
                      )}
                    </span>
                  )}
                  {showLineNumbers && (
                    <span
                      aria-hidden="true"
                      data-line-gutter=""
                      onPointerDown={
                        onSelectLines ? (ev) => startGutterSelect(ev, line.lineNumber) : undefined
                      }
                      {...stylex.props(
                        styles.gutter,
                        onSelectLines && styles.gutterSelectable,
                        isHighlighted && styles.gutterHighlighted,
                        isSelected && styles.gutterSelected,
                      )}
                    >
                      {line.lineNumber}
                    </span>
                  )}
                  <span
                    data-line-code=""
                    {...stylex.props(styles.code, wrap && styles.codeWrapped)}
                  >
                    {renderTokens(line.tokens)}
                  </span>
                </div>
              );
            })}
          </div>
        );
      })}
      {floating.map(({ mark, left, top }) => (
        <span key={`${mark.number}`} style={{ left, top }} {...stylex.props(styles.floatingMark)}>
          <CodeMarkBadge number={mark.number} kind={mark.kind} active />
        </span>
      ))}
    </div>
  );
});

const flashFade = stylex.keyframes({
  from: { backgroundColor: `color-mix(in srgb, ${theme.accent} 45%, ${theme.canvas})` },
  to: { backgroundColor: `color-mix(in srgb, ${theme.accent} 10%, transparent)` },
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
  // Hangs from the mark's first character on the line above, never over the marked text.
  floatingMark: {
    position: "absolute",
    zIndex: 1,
    display: "flex",
    pointerEvents: "none",
  },
  rowSelected: {
    backgroundColor: `color-mix(in srgb, ${theme.accent} 35%, ${theme.canvas})`,
  },
  rowFlash: {
    animationName: flashFade,
    animationDuration: `${FLASH_MS}ms`,
    animationTimingFunction: "ease-out",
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
