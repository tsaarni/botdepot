/** Multi-kind file renderer: source, Markdown, table, patch, and HTML preview, image, PDF, media, directory, and binary. */

import * as stylex from "@stylexjs/stylex";
import { memo } from "react";
import type { FileViewResponse, HighlightedLine } from "../../../protocol/rest-api.ts";
import type { FileTarget } from "../../../shared/file-links.ts";
import { formatBytes } from "../../base/format.ts";
import { focus } from "../../base/style/focus.ts";
import { looks } from "../../base/style/looks.ts";
import {
  fontSize,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
} from "../../base/style/theme.stylex.ts";
import { AppIcon } from "../../ui/app-icon.tsx";
import { Button } from "../../ui/button.tsx";
import { DiffCard } from "../../views/code/diff-view.tsx";
import { SourceView, type SourceViewProps } from "../../views/code/source-view.tsx";
import { Markdown } from "../../views/markdown/markdown-renderer.tsx";
import { HtmlPage, type PageText } from "./html-page.tsx";

/** The view to show; every `SourceView` prop applies to the kinds shown as source. */
export interface FileViewProps extends Omit<SourceViewProps, "lines"> {
  view: FileViewResponse;
  /** Preview or source for kinds that have both (`markdown`, `patch`, `html`). */
  mode?: "preview" | "source";
  onOpenFile?: (target: FileTarget) => void;
  /** Attach the context or the errors of a submitted HTML page to the prompt. */
  onAttach?: (what: PageText, text: string) => void;
  /** The context of the page that the prompt holds now. */
  attachedContext?: string;
  /** The errors of the page that the prompt holds now. */
  attachedErrors?: string;
}

export const FileView = memo(function FileView({
  view,
  mode = "preview",
  onOpenFile,
  onAttach,
  attachedContext,
  attachedErrors,
  ...sourceProps
}: FileViewProps) {
  const source = (lines: HighlightedLine[]) => <SourceView lines={lines} {...sourceProps} />;
  switch (view.kind) {
    case "code":
      return source(view.lines);

    case "markdown":
      return mode === "preview" ? (
        <div {...stylex.props(styles.markdownPreview)}>
          <Markdown blocks={view.compiledBlocks} />
        </div>
      ) : (
        source(view.lines)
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
                onOpenFile && diff.path
                  ? () => onOpenFile({ path: diff.path, startLine: diff.hunks[0]?.range?.newStart })
                  : undefined
              }
            />
          ))}
        </div>
      ) : (
        source(view.lines)
      );

    case "html":
      return mode === "preview" ? (
        <HtmlPage
          key={view.rawUrl}
          url={view.rawUrl}
          title={view.displayPath}
          onAttach={onAttach}
          attachedContext={attachedContext}
          attachedErrors={attachedErrors}
        />
      ) : (
        source(view.lines ?? [])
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
                onClick={() => onOpenFile?.({ path: entry.path, folder: entry.isDirectory })}
                {...stylex.props(styles.dirRow, focus.ring)}
              >
                <AppIcon name={entry.isDirectory ? "folder" : "file"} size={14} />
                <span {...stylex.props(looks.truncate)}>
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
          {view.reason && <div {...stylex.props(styles.binaryReason)}>{view.reason}</div>}
          {view.rawUrl ? (
            <a href={view.rawUrl} download {...stylex.props(styles.downloadLink)}>
              <Button size="small">Download raw file</Button>
            </a>
          ) : (
            <div {...stylex.props(styles.binaryMeta)}>Files over 10 MB cannot be downloaded.</div>
          )}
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
  binaryReason: {
    fontSize: fontSize.sm,
    color: theme.textBody,
  },
  downloadLink: {
    textDecoration: "none",
  },
});
