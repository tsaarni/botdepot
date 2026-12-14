/** Multi-kind file renderer: source, Markdown, table, patch, and HTML preview, image, PDF, media, directory, and binary. */
import * as stylex from "@stylexjs/stylex";
import { memo } from "react";
import type { FileViewResponse } from "../../protocol/rest-api.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import type { CodeRange, FileMark, FileTarget } from "../file-links.ts";
import { FileMarkdownBlocks } from "../mdx-renderer.tsx";
import { focus } from "../style/focus.ts";
import { fontSize, lineHeight, radius, sizes, space, theme } from "../style/theme.stylex.ts";
import { DiffCard } from "./diff-view.tsx";
import { type LineRange, SourceView } from "./source-view.tsx";

export interface FileViewProps {
  view: FileViewResponse;
  highlightStart?: number;
  highlightEnd?: number;
  /** Preview or source for kinds that have both (`markdown`, `patch`, `html`). */
  mode?: "preview" | "source";
  onOpenFile?: (target: FileTarget) => void;
  /** Selected lines or characters in the source view, and the handler that makes line numbers selectable. */
  selection?: CodeRange | null;
  onSelectLines?: (range: LineRange) => void;
  /** Each new value scrolls to the highlighted lines again and flashes them. */
  revealKey?: unknown;
  /** Numbered places in the source view, and the lines a hovered code link points at. */
  marks?: readonly FileMark[];
  hoverRange?: CodeRange | null;
  /** Called when the reader picks one of several marks starting on a line. */
  onOpenMark?: (mark: FileMark) => void;
  /** Marks drawn solid: the place the view was opened at, or the places of a walkthrough step. */
  activeRanges?: readonly CodeRange[];
  /** Fade the marks not in `activeRanges`, while a walkthrough step points at its own place. */
  fadeInactive?: boolean;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const FileView = memo(function FileView({
  view,
  highlightStart,
  highlightEnd,
  mode = "preview",
  onOpenFile,
  selection,
  onSelectLines,
  revealKey,
  marks,
  hoverRange,
  onOpenMark,
  activeRanges,
  fadeInactive,
}: FileViewProps) {
  switch (view.kind) {
    case "code":
      return (
        <>
          {view.truncated && (
            <div {...stylex.props(styles.truncationBanner)}>
              Showing first {view.lines.length} of {view.totalLines} lines.
            </div>
          )}
          <SourceView
            lines={view.lines}
            highlightStart={highlightStart}
            highlightEnd={highlightEnd}
            autoScrollToHighlight
            selection={selection}
            onSelectLines={onSelectLines}
            revealKey={revealKey}
            marks={marks}
            hoverRange={hoverRange}
            onOpenMark={onOpenMark}
            activeRanges={activeRanges}
            fadeInactive={fadeInactive}
          />
        </>
      );

    case "markdown":
      return mode === "preview" ? (
        <div {...stylex.props(styles.markdownPreview)}>
          <FileMarkdownBlocks blocks={view.compiledBlocks} />
        </div>
      ) : (
        <SourceView
          lines={view.lines}
          highlightStart={highlightStart}
          highlightEnd={highlightEnd}
          autoScrollToHighlight
          selection={selection}
          onSelectLines={onSelectLines}
          revealKey={revealKey}
          marks={marks}
          hoverRange={hoverRange}
          onOpenMark={onOpenMark}
          activeRanges={activeRanges}
          fadeInactive={fadeInactive}
        />
      );

    case "patch":
      return mode === "preview" ? (
        <div {...stylex.props(styles.patchList)}>
          {view.files.map((diff, index) => (
            <DiffCard
              // A patch may change one path in several sections.
              // biome-ignore lint/suspicious/noArrayIndexKey: the list is fixed for this view
              key={`${diff.path}:${index}`}
              path={diff.path}
              diff={diff}
              onOpen={
                onOpenFile
                  ? () => onOpenFile({ path: diff.path, startLine: diff.hunks[0]?.newStart })
                  : undefined
              }
            />
          ))}
        </div>
      ) : (
        <SourceView
          lines={view.lines}
          highlightStart={highlightStart}
          highlightEnd={highlightEnd}
          autoScrollToHighlight
          selection={selection}
          onSelectLines={onSelectLines}
          revealKey={revealKey}
          marks={marks}
          hoverRange={hoverRange}
          onOpenMark={onOpenMark}
          activeRanges={activeRanges}
          fadeInactive={fadeInactive}
        />
      );

    case "html":
      // `sandbox` without `allow-scripts` matches the raw route's CSP: no scripts, opaque origin.
      return mode === "preview" ? (
        <iframe
          src={view.rawUrl}
          title={view.displayPath}
          sandbox=""
          {...stylex.props(styles.frame)}
        />
      ) : (
        <SourceView
          lines={view.lines}
          highlightStart={highlightStart}
          highlightEnd={highlightEnd}
          autoScrollToHighlight
          selection={selection}
          onSelectLines={onSelectLines}
          revealKey={revealKey}
          marks={marks}
          hoverRange={hoverRange}
          onOpenMark={onOpenMark}
          activeRanges={activeRanges}
          fadeInactive={fadeInactive}
        />
      );

    case "image":
      return (
        <div {...stylex.props(styles.mediaWrap)}>
          <img src={view.rawUrl} alt={view.displayPath} {...stylex.props(styles.image)} />
        </div>
      );

    case "pdf":
      return <iframe src={view.rawUrl} title={view.displayPath} {...stylex.props(styles.frame)} />;

    case "media":
      return (
        <div {...stylex.props(styles.mediaWrap)}>
          {view.mimeType.startsWith("audio/") ? (
            <audio controls src={view.rawUrl} {...stylex.props(styles.audio)}>
              <track kind="captions" />
            </audio>
          ) : (
            <video controls src={view.rawUrl} {...stylex.props(styles.video)}>
              <track kind="captions" />
            </video>
          )}
        </div>
      );

    case "directory":
      return (
        <ul {...stylex.props(styles.dirList)}>
          {view.entries.map((entry) => (
            <li key={entry.path}>
              <button
                type="button"
                disabled={!onOpenFile}
                onClick={() => onOpenFile?.({ path: entry.path })}
                {...stylex.props(styles.dirRow, focus.ring)}
              >
                <AppIcon name={entry.isDirectory ? "folder" : "file"} size={14} />
                <span {...stylex.props(styles.dirName)}>
                  {entry.name}
                  {entry.isDirectory ? "/" : ""}
                </span>
                {!entry.isDirectory && (
                  <span {...stylex.props(styles.dirSize)}>{formatBytes(entry.size)}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      );

    case "binary":
      return (
        <div {...stylex.props(styles.binaryCard)}>
          <div {...stylex.props(styles.binaryTitle)}>{view.displayPath}</div>
          <div {...stylex.props(styles.binaryMeta)}>
            {view.mimeType} · {formatBytes(view.size)}
          </div>
          <a href={view.rawUrl} download {...stylex.props(styles.downloadLink)}>
            <Button size="small">Download raw file</Button>
          </a>
        </div>
      );
  }
});

const styles = stylex.create({
  patchList: {
    display: "flex",
    flexDirection: "column",
    gap: space.md,
    paddingBlock: space.md,
    paddingInline: space.md,
  },
  truncationBanner: {
    paddingBlock: space.xs,
    paddingInline: space.md,
    backgroundColor: theme.warningSurface,
    color: theme.warning,
    fontSize: fontSize.xs,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: theme.warningBorder,
  },
  markdownPreview: {
    width: "100%",
    maxWidth: sizes.frameWidth,
    marginInline: "auto",
    padding: space.lg,
  },
  mediaWrap: {
    flex: 1,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: space.lg,
    backgroundColor: theme.surface,
  },
  image: {
    maxWidth: "100%",
    maxHeight: "100%",
    objectFit: "contain",
    borderRadius: radius.sm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
  },
  frame: {
    flex: 1,
    width: "100%",
    borderWidth: 0,
    minHeight: sizes.codeHeight,
  },
  audio: {
    width: "100%",
  },
  video: {
    maxWidth: "100%",
    maxHeight: "100%",
  },
  dirList: {
    margin: 0,
    padding: space.sm,
    listStyle: "none",
    display: "flex",
    flexDirection: "column",
    gap: space.xxs,
  },
  dirRow: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    width: "100%",
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
    color: theme.textBody,
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
    cursor: { default: "pointer", ":disabled": "default" },
    textAlign: "left",
  },
  dirName: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  dirSize: {
    marginInlineStart: "auto",
    color: theme.textMuted,
    fontSize: fontSize.xs,
    flexShrink: 0,
  },
  binaryCard: {
    margin: space.lg,
    padding: space.lg,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
    backgroundColor: theme.surface,
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: space.sm,
  },
  binaryTitle: {
    fontFamily: theme.mono,
    fontSize: fontSize.sm,
    color: theme.text,
    wordBreak: "break-all",
  },
  binaryMeta: {
    fontSize: fontSize.xs,
    color: theme.textMuted,
  },
  downloadLink: {
    textDecoration: "none",
  },
});
