/** Inline `<Excerpt path="..." lines="10-30" highlight="15-18" />` card backed by the host file API. */
import * as stylex from "@stylexjs/stylex";
import { memo, useEffect, useMemo, useState } from "react";
import type { FileViewResponse } from "../../protocol/rest-api.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { IconAction } from "../controls/icon-action.tsx";
import { parseLineRange, useFileViewer } from "../file-viewer-context.tsx";
import { focus } from "../style/focus.ts";
import { fontSize, fontWeight, radius, sizes, space, theme } from "../style/theme.stylex.ts";
import { useWrap } from "../wrap-preference.ts";
import { SourceView } from "./source-view.tsx";

export interface ExcerptProps {
  path: string;
  lines?: string | number;
  highlight?: string | number;
  caption?: string;
}

export const Excerpt = memo(function Excerpt({ path, lines, highlight, caption }: ExcerptProps) {
  const viewer = useFileViewer();
  const { startLine, endLine } = parseLineRange(lines);
  const hi = parseLineRange(highlight);
  const hiStart = hi.startLine;
  const hiEnd = hi.endLine ?? hiStart;
  // Highlighted lines, without scrolling the page to them.
  const place = useMemo(
    () => (hiStart !== undefined ? { startLine: hiStart, endLine: hiEnd ?? hiStart } : null),
    [hiStart, hiEnd],
  );
  const [view, setView] = useState<FileViewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [wrap, toggleWrap] = useWrap(view?.kind === "code" ? view.language : undefined);

  useEffect(() => {
    if (!viewer) return;
    const ctrl = new AbortController();
    setError(null);
    viewer
      .fetchFile(path, { startLine, endLine }, ctrl.signal)
      .then((res) => {
        if (!ctrl.signal.aborted) setView(res);
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) {
          setError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => ctrl.abort();
  }, [viewer, path, startLine, endLine]);

  const displayPath = view?.displayPath ?? path;
  const lineBadge =
    startLine !== undefined
      ? endLine && endLine !== startLine
        ? `L${startLine}–${endLine}`
        : `L${startLine}`
      : undefined;

  function handleCopy() {
    if (view?.kind !== "code" || !view.raw) return;
    void navigator.clipboard?.writeText(view.raw).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  }

  return (
    <figure {...stylex.props(styles.card)}>
      <div {...stylex.props(styles.header)}>
        <button
          type="button"
          onClick={() =>
            viewer?.openFile({
              path,
              startLine: hi.startLine ?? startLine,
              endLine: hi.endLine ?? endLine,
            })
          }
          disabled={!viewer}
          title={`Open full file: ${displayPath}`}
          {...stylex.props(styles.pathBtn, focus.ring)}
        >
          <AppIcon name="file" size={13} />
          <span {...stylex.props(styles.pathText)}>{displayPath}</span>
          {lineBadge && <span {...stylex.props(styles.rangeBadge)}>{lineBadge}</span>}
        </button>

        <div {...stylex.props(styles.actions)}>
          {view?.kind === "code" && view.language !== "text" && (
            <span {...stylex.props(styles.lang)}>{view.language}</span>
          )}
          {view?.kind === "code" && (
            <IconAction
              icon="wrap"
              label={wrap ? "Unwrap lines" : "Wrap lines"}
              pressed={wrap}
              onClick={toggleWrap}
            />
          )}
          {view?.kind === "code" && view.raw && (
            <IconAction
              icon={copied ? "check" : "copy"}
              label={copied ? "Copied" : "Copy excerpt"}
              onClick={handleCopy}
            />
          )}
          {viewer && (
            <IconAction
              icon="external"
              label="Open full file"
              onClick={() =>
                viewer.openFile({
                  path,
                  startLine: hi.startLine ?? startLine,
                  endLine: hi.endLine ?? endLine,
                })
              }
            />
          )}
        </div>
      </div>

      {error && <div {...stylex.props(styles.status)}>{error}</div>}
      {!error && !view && <div {...stylex.props(styles.status)}>Loading excerpt…</div>}

      {view?.kind === "code" && (
        <div {...stylex.props(styles.body)}>
          <SourceView lines={view.lines} place={place} wrap={wrap} />
        </div>
      )}

      {view && view.kind !== "code" && (
        <div {...stylex.props(styles.status)}>
          Non-text file ({view.kind}) — click the header to open in the file viewer.
        </div>
      )}

      {caption && <figcaption {...stylex.props(styles.caption)}>{caption}</figcaption>}
    </figure>
  );
});

const styles = stylex.create({
  card: {
    marginBlock: space.md,
    marginInline: 0,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
    backgroundColor: theme.surface,
    overflow: "hidden",
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    backgroundColor: theme.surfaceRaised,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: theme.border,
  },
  pathBtn: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    minWidth: 0,
    padding: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: { default: theme.text, ":hover": theme.accent },
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    cursor: "pointer",
    textAlign: "left",
  },
  pathText: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  rangeBadge: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
    flexShrink: 0,
  },
  actions: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    flexShrink: 0,
  },
  lang: {
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    color: theme.textMuted,
  },
  body: {
    backgroundColor: theme.canvas,
    maxHeight: sizes.codeHeight,
    overflowY: "auto",
  },
  status: {
    paddingBlock: space.sm,
    paddingInline: space.md,
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
  caption: {
    paddingBlock: space.xs,
    paddingInline: space.md,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: theme.border,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.regular,
  },
});
