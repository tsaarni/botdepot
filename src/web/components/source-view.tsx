/** Dual-theme Shiki text/source viewer with optional line numbers, highlights, and chunked `content-visibility`. */
import * as stylex from "@stylexjs/stylex";
import { type CSSProperties, memo, useEffect, useMemo, useRef } from "react";
import type { HighlightedLine, HighlightToken } from "../../protocol/rest-api.ts";
import { fontSize, lineHeight, space, theme } from "../style/theme.stylex.ts";

const CHUNK_SIZE = 50;

/** Prose languages whose code blocks and excerpts wrap long lines until the reader turns wrapping off. */
const WRAPPED_LANGUAGES = new Set(["markdown", "mdx", "text"]);

/** Whether a view of `language` starts with long lines wrapped. */
export function wrapsByDefault(language: string | undefined): boolean {
  return WRAPPED_LANGUAGES.has(language || "text");
}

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

export interface SourceViewProps {
  lines: HighlightedLine[];
  highlightStart?: number;
  highlightEnd?: number;
  autoScrollToHighlight?: boolean;
  showLineNumbers?: boolean;
  /** Wrap long lines at the view's edge instead of scrolling sideways. */
  wrap?: boolean;
}

export const SourceView = memo(function SourceView({
  lines,
  highlightStart,
  highlightEnd,
  autoScrollToHighlight = false,
  showLineNumbers = true,
  wrap = false,
}: SourceViewProps) {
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
    firstHighlightRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [autoScrollToHighlight, highlightStart, lines.length]);

  const hiEnd = highlightEnd ?? highlightStart;

  return (
    <div {...stylex.props(styles.root)}>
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
              return (
                <div
                  key={line.lineNumber}
                  ref={isFirstHighlight ? firstHighlightRef : undefined}
                  {...stylex.props(
                    styles.row,
                    wrap && styles.rowWrapped,
                    !showLineNumbers && styles.rowNoGutter,
                    isHighlighted && styles.rowHighlighted,
                  )}
                >
                  {showLineNumbers && (
                    <span
                      aria-hidden="true"
                      {...stylex.props(styles.gutter, isHighlighted && styles.gutterHighlighted)}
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
  rowHighlighted: {
    backgroundColor: theme.accentSurface,
    boxShadow: `inset 3px 0 0 ${theme.accent}`,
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
