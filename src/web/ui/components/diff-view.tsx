/** Syntax-highlighted unified diff viewer shared by `ToolCard` and future workspace diff panels. */

import * as stylex from "@stylexjs/stylex";
import { memo, useEffect, useState } from "react";
import type { HighlightedDiffResponse } from "../../../protocol/rest-api.ts";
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
import { CodeCardPath, codeCard } from "./code-card.tsx";
import { renderTokens } from "./source-view.tsx";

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

  const firstChangedLine = diff?.hunks[0]?.newStart;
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
  path: string;
  /** The highlighted diff; `null` or absent while it loads or when `status` reports an error. */
  diff?: HighlightedDiffResponse | null;
  /** A loading or error line shown instead of the hunks. */
  status?: string;
  /** Opens `path`; without it the path is plain text. */
  onOpen?: () => void;
}

/** A bordered diff of one file: path and change stats, then highlighted hunks. */
export const DiffCard = memo(function DiffCard({ path, diff, status, onOpen }: DiffCardProps) {
  return (
    <div {...stylex.props(codeCard.frame, styles.wrap)}>
      <div {...stylex.props(codeCard.header)}>
        <CodeCardPath path={path} title={`Open ${path}`} onOpen={onOpen} />

        {diff && (
          <div {...stylex.props(styles.stats)}>
            {diff.isNewFile && <span {...stylex.props(styles.newBadge)}>new</span>}
            {diff.additions > 0 && <span {...stylex.props(styles.statAdd)}>+{diff.additions}</span>}
            {diff.deletions > 0 && <span {...stylex.props(styles.statDel)}>-{diff.deletions}</span>}
          </div>
        )}
      </div>

      {status && <div {...stylex.props(codeCard.status)}>{status}</div>}

      {!status && diff && diff.hunks.length === 0 && (
        <div {...stylex.props(codeCard.status)}>No line changes</div>
      )}

      {!status && diff && diff.hunks.length > 0 && (
        <div {...stylex.props(styles.body)}>
          {diff.hunks.map((hunk) => (
            <div key={`${hunk.oldStart}:${hunk.newStart}`}>
              <div {...stylex.props(styles.hunkHeader)}>
                @@ -{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@
              </div>
              {hunk.lines.map((line) => (
                <div
                  key={`${line.type}:${line.oldLine ?? ""}:${line.newLine ?? ""}`}
                  {...stylex.props(
                    styles.line,
                    line.type === "add" && styles.lineAdd,
                    line.type === "remove" && styles.lineRemove,
                  )}
                >
                  <span aria-hidden="true" {...stylex.props(styles.lineNum)}>
                    {line.oldLine ?? ""}
                  </span>
                  <span aria-hidden="true" {...stylex.props(styles.lineNum)}>
                    {line.newLine ?? ""}
                  </span>
                  <span
                    aria-hidden="true"
                    {...stylex.props(
                      styles.sign,
                      line.type === "add" && styles.signAdd,
                      line.type === "remove" && styles.signRemove,
                    )}
                  >
                    {line.type === "add" ? "+" : line.type === "remove" ? "-" : " "}
                  </span>
                  <span {...stylex.props(styles.code)}>{renderTokens(line.tokens)}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
});

const styles = stylex.create({
  wrap: {
    backgroundColor: theme.canvas,
  },
  stats: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    flexShrink: 0,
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
  line: {
    display: "flex",
    minWidth: "fit-content",
    paddingInlineEnd: space.md,
  },
  lineAdd: {
    backgroundColor: `color-mix(in srgb, ${theme.success} 10%, transparent)`,
  },
  lineRemove: {
    backgroundColor: `color-mix(in srgb, ${theme.error} 10%, transparent)`,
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
    whiteSpace: "pre",
    color: theme.textBody,
  },
});
