/** Syntax-highlighted unified diff viewer shared by `ToolCard` and future workspace diff panels. */

import * as stylex from "@stylexjs/stylex";
import { memo, useEffect, useState } from "react";
import type { DiffHunk, HighlightedDiffResponse } from "../../../protocol/rest-api.ts";
import {
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
} from "../../base/style/theme.stylex.ts";
import { fetchSessionDiff } from "../../data/files/file-fetch.ts";
import { useFileViewer } from "../../data/files/file-viewer-context.tsx";
import { useWrap } from "../../data/state/wrap-preference.ts";
import { CodeActions, CodeCardPath, codeCard } from "./code-card.tsx";
import { lineTint, renderTokens } from "./code-line.tsx";

export interface DiffViewProps {
  path: string;
  oldText?: string | null;
  newText: string;
}

export const DiffView = memo(function DiffView({ path, oldText, newText }: DiffViewProps) {
  const viewer = useFileViewer();
  const [diff, setDiff] = useState<HighlightedDiffResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sessionId = viewer?.sessionId;
  useEffect(() => {
    if (!sessionId) return;
    const ctrl = new AbortController();
    setError(null);
    fetchSessionDiff(sessionId, { path, oldText, newText }, ctrl.signal)
      .then((res) => {
        if (!ctrl.signal.aborted) setDiff(res);
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) {
          setError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => ctrl.abort();
  }, [sessionId, path, oldText, newText]);

  const firstChangedLine = diff?.hunks[0]?.range?.newStart;
  return (
    <DiffCard
      path={path}
      diff={diff}
      status={error ?? (diff ? undefined : "Highlighting diff…")}
      onOpen={viewer ? () => viewer.openFile({ path, startLine: firstChangedLine }) : undefined}
    />
  );
});

export interface DiffCardProps {
  /** The changed file; empty when it is unknown. */
  path: string;
  /** The highlighted diff; `null` or absent while it loads or when `status` reports an error. */
  diff?: HighlightedDiffResponse | null;
  /** A loading or error line shown instead of the hunks. */
  status?: string;
  /** Opens `path`; without it the path is plain text. */
  onOpen?: () => void;
  /** What the copy button copies; without it there is no copy button. */
  copyText?: string;
}

/** A bordered diff of one file: path and change stats, then highlighted hunks. */
export const DiffCard = memo(function DiffCard({
  path,
  diff,
  status,
  onOpen,
  copyText,
}: DiffCardProps) {
  const [wrap, toggleWrap] = useWrap(diff?.language);
  return (
    <div data-code-card="" {...stylex.props(codeCard.frame, styles.wrap)}>
      <div {...stylex.props(codeCard.header)}>
        {path ? (
          <CodeCardPath path={path} title={`Open ${path}`} onOpen={onOpen} />
        ) : (
          <span {...stylex.props(codeCard.lang)}>diff</span>
        )}

        {diff && (
          <div {...stylex.props(codeCard.actions)}>
            {diff.isNewFile && <span {...stylex.props(styles.stat, styles.newBadge)}>new</span>}
            {diff.additions > 0 && (
              <span {...stylex.props(styles.stat, styles.statAdd)}>+{diff.additions}</span>
            )}
            {diff.deletions > 0 && (
              <span {...stylex.props(styles.stat, styles.statDel)}>−{diff.deletions}</span>
            )}
            <CodeActions wrap={wrap} onToggleWrap={toggleWrap} text={copyText} label="Copy diff" />
          </div>
        )}
      </div>

      {status && <div {...stylex.props(codeCard.status)}>{status}</div>}

      {!status && diff && diff.hunks.length === 0 && (
        <div {...stylex.props(codeCard.status)}>No line changes</div>
      )}

      {!status && diff && diff.hunks.length > 0 && (
        <div {...stylex.props(styles.body)}>
          <div data-wrap={wrap ? "on" : "off"} {...stylex.props(styles.rows)}>
            {diff.hunks.map((hunk, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the hunks of a diff do not move
              <HunkRows key={index} hunk={hunk} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
});

/** One hunk; without a `range` it has no `@@` row and no line numbers. */
function HunkRows({ hunk }: { hunk: DiffHunk }) {
  const { range } = hunk;
  return (
    <div>
      {range && (
        <div {...stylex.props(styles.hunkHeader)}>
          @@ -{range.oldStart},{range.oldLines} +{range.newStart},{range.newLines} @@
        </div>
      )}
      {hunk.lines.map((line, index) => {
        const change = line.type === "context" ? undefined : line.type;
        return (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: the lines of a hunk do not move
            key={index}
            {...stylex.props(styles.line, lineTint(line.tokens, change))}
          >
            {range && (
              <>
                <span aria-hidden="true" {...stylex.props(styles.lineNum)}>
                  {line.oldLine ?? ""}
                </span>
                <span aria-hidden="true" {...stylex.props(styles.lineNum)}>
                  {line.newLine ?? ""}
                </span>
              </>
            )}
            <span
              aria-hidden="true"
              {...stylex.props(
                styles.sign,
                change === "add" && styles.signAdd,
                change === "remove" && styles.signRemove,
              )}
            >
              {change === "add" ? "+" : change === "remove" ? "−" : ""}
            </span>
            <span {...stylex.props(styles.code)}>{renderTokens(line.tokens, change)}</span>
          </div>
        );
      })}
    </div>
  );
}

const styles = stylex.create({
  wrap: {
    backgroundColor: theme.canvas,
  },
  stat: {
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
  },
  newBadge: {
    color: theme.accentStrong,
    backgroundColor: theme.accentSurface,
    paddingInline: space.xs,
    borderRadius: radius.sm,
    fontWeight: fontWeight.medium,
  },
  statAdd: {
    color: theme.success,
  },
  statDel: {
    color: theme.error,
  },
  body: {
    overflowX: "auto",
    maxHeight: sizes.codeHeight,
    overflowY: "auto",
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
  },
  hunkHeader: {
    paddingBlock: space.xxs,
    paddingInline: space.sm,
    backgroundColor: theme.surface,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    borderBlockWidth: 1,
    borderBlockStyle: "solid",
    borderBlockColor: theme.border,
  },
  // Unwrapped, every row is as wide as the longest, so row tints reach the end of a scrolled line.
  rows: {
    width: { default: "max-content", ":is([data-wrap=on])": "auto" },
    minWidth: "100%",
    // Every line inherits these, so wrapping changes one attribute.
    whiteSpace: { default: "pre", ":is([data-wrap=on])": "pre-wrap" },
    overflowWrap: { default: "normal", ":is([data-wrap=on])": "anywhere" },
  },
  line: {
    display: "flex",
    paddingInlineEnd: space.md,
  },
  lineNum: {
    width: 38,
    paddingInlineEnd: space.xs,
    textAlign: "right",
    color: theme.textMuted,
    opacity: 0.6,
    userSelect: "none",
    flexShrink: 0,
  },
  sign: {
    width: 16,
    textAlign: "center",
    userSelect: "none",
    flexShrink: 0,
    color: theme.textMuted,
  },
  signAdd: {
    color: theme.success,
    fontWeight: fontWeight.semibold,
  },
  signRemove: {
    color: theme.error,
    fontWeight: fontWeight.semibold,
  },
  code: {
    flexGrow: 1,
    minWidth: 0,
    color: theme.textBody,
  },
});
