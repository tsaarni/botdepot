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
import { fontSize, lineHeight, space, theme } from "../style/theme.stylex.ts";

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
}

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
              const isSelected =
                !!selection &&
                line.lineNumber >= selection.startLine &&
                line.lineNumber <= selection.endLine;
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
                    isSelected && styles.rowSelected,
                  )}
                >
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
    boxShadow: `inset 3px 0 0 ${theme.accent}`,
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
