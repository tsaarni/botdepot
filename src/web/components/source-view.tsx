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
  useMemo,
  useRef,
} from "react";
import type { HighlightedLine, HighlightToken } from "../../protocol/rest-api.ts";
import type { FileMark } from "../file-links.ts";
import { duration, fontSize, lineHeight, space, theme } from "../style/theme.stylex.ts";
import { CodeMarkBadge, markColorVars } from "./code-mark-badge.tsx";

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

export interface SourceViewProps {
  lines: HighlightedLine[];
  highlightStart?: number;
  highlightEnd?: number;
  autoScrollToHighlight?: boolean;
  showLineNumbers?: boolean;
  /** Wrap long lines at the view's edge instead of scrolling sideways. */
  wrap?: boolean;
  /** Lines the reader selected, shown with a selection tint. */
  selection?: LineRange | null;
  /** Called when the reader clicks, shift-clicks, or drags over line numbers. */
  onSelectLines?: (range: LineRange) => void;
  /** Each new value scrolls to the highlighted lines again and flashes them. */
  revealKey?: unknown;
  /** Numbered places, shown in a column before the line numbers. */
  marks?: readonly FileMark[];
  /** Lines the reader points at elsewhere, such as a hovered code link, shown with a soft tint. */
  hoverRange?: LineRange | null;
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
}: SourceViewProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const firstHighlightRef = useRef<HTMLDivElement>(null);

  const chunks = useMemo(() => {
    const out: HighlightedLine[][] = [];
    for (let i = 0; i < lines.length; i += CHUNK_SIZE) {
      out.push(lines.slice(i, i + CHUNK_SIZE));
    }
    return out;
  }, [lines]);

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
              const isHovered = inRange(line.lineNumber, hoverRange);
              const isActiveMark = (m: FileMark) =>
                (m.startLine === hoverRange?.startLine && m.endLine === hoverRange.endLine) ||
                (m.startLine === highlightStart && m.endLine === hiEnd);
              const startingMark = marks?.find((m) => m.startLine === line.lineNumber);
              // The bar segment drawn on this row: an active mark's bar wins over others.
              const covering = marks?.filter(
                (m) => m.endLine > m.startLine && inRange(line.lineNumber, m),
              );
              const barMark = covering?.find(isActiveMark) ?? covering?.[0];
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
                    isSelected && styles.rowSelected,
                  )}
                >
                  {marks && marks.length > 0 && (
                    <span
                      style={barMark ? markColorVars(barMark.kind) : undefined}
                      {...stylex.props(
                        styles.markCell,
                        barMark && styles.markBar,
                        barMark?.startLine === line.lineNumber && styles.markBarStart,
                        barMark?.endLine === line.lineNumber && styles.markBarEnd,
                        barMark && isActiveMark(barMark) && styles.markBarActive,
                      )}
                    >
                      {startingMark && (
                        <CodeMarkBadge
                          number={startingMark.number}
                          kind={startingMark.kind}
                          active={isActiveMark(startingMark)}
                        />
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
                  <span {...stylex.props(styles.code, wrap && styles.codeWrapped)}>
                    {renderTokens(line.tokens)}
                  </span>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
});

const flashFade = stylex.keyframes({
  from: { backgroundColor: `color-mix(in srgb, ${theme.accent} 45%, ${theme.canvas})` },
  to: { backgroundColor: `color-mix(in srgb, ${theme.accent} 10%, transparent)` },
});

const styles = stylex.create({
  root: {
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
    width: 22,
    flexShrink: 0,
    zIndex: 0,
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
      transitionProperty: "background-color",
      transitionDuration: duration.fast,
      transitionTimingFunction: "ease-out",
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
  markBarActive: {
    "::before": {
      backgroundColor: "var(--mark)",
    },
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
