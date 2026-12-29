/**
 * Inline `<Excerpt path="..." lines="10-30" highlight="15-18" rev="main" />` card backed by the
 * host file API; `rev` shows the lines as they are at that git revision, and `diff` their changes
 * as a `?diff=` link does.
 */

import * as stylex from "@stylexjs/stylex";
import { memo, useContext, useEffect, useMemo, useState } from "react";
import type { FileViewResponse } from "../../../protocol/rest-api.ts";
import { fileKey, parseLineRange } from "../../../shared/file-links.ts";
import { StaticPageContext } from "../../base/static-page.tsx";
import { fontSize, fontWeight, sizes, space, theme } from "../../base/style/theme.stylex.ts";
import { targetInDocument, useDocument } from "../../data/files/document-context.ts";
import { fetchSessionFile } from "../../data/files/file-fetch.ts";
import { useFileViewer } from "../../data/files/file-viewer-context.tsx";
import { useWrap } from "../../data/state/wrap-preference.ts";
import { IconButton } from "../../ui/icon-button.tsx";
import { CodeActions, CodeCardPath, codeCard } from "./code-card.tsx";
import { DiffBadge } from "./diff-badge.tsx";
import { RevisionBadge } from "./revision-badge.tsx";
import { SourceView } from "./source-view.tsx";

export interface ExcerptProps {
  /** Required, but a document may lack it, or have it without a value: the card then says so. */
  path?: string | true;
  lines?: string | number;
  highlight?: string | number;
  caption?: string;
  /** Show the file as it is at this git revision instead of on disk. */
  rev?: string;
  /** Show the lines' changes: `A...B`, `A..B`, or `A`, as in a `?diff=` link. */
  diff?: string;
  /** What to show, or why it cannot, in a document exported with its excerpts; nothing is loaded then. */
  view?: FileViewResponse | { error: string };
}

export const Excerpt = memo(function Excerpt({
  path: givenPath,
  lines,
  highlight,
  caption,
  rev,
  diff,
  view: given,
}: ExcerptProps) {
  const path = typeof givenPath === "string" ? givenPath.trim() : "";
  const viewer = useFileViewer();
  const document = useDocument();
  // In a document, the path starts from the document's directory.
  const file = targetInDocument(document, { path, ...(diff ? { diff } : rev ? { rev } : {}) });
  const { startLine, endLine } = parseLineRange(lines);
  const hi = parseLineRange(highlight);
  const hiStart = hi.startLine;
  const hiEnd = hi.endLine ?? hiStart;
  // Highlighted lines, without scrolling the page to them.
  const place = useMemo(
    () => (hiStart !== undefined ? { startLine: hiStart, endLine: hiEnd ?? hiStart } : null),
    [hiStart, hiEnd],
  );
  const [loaded, setView] = useState<FileViewResponse | null>(null);
  const [loadError, setError] = useState<string | null>(null);
  const givenError = given && "error" in given ? given.error : null;
  const error = path ? (givenError ?? loadError) : "The excerpt needs a path.";
  const view = given && "kind" in given ? given : loaded;
  const isStatic = useContext(StaticPageContext);
  const [wrap, toggleWrap] = useWrap(view?.kind === "code" ? view.language : undefined);

  const sessionId = viewer?.sessionId;
  useEffect(() => {
    if (!sessionId || !path || given) return;
    const ctrl = new AbortController();
    setError(null);
    fetchSessionFile(
      sessionId,
      file.path,
      { startLine, endLine, ...(diff ? { diff } : file.rev ? { rev: file.rev } : {}) },
      ctrl.signal,
    )
      .then((res) => {
        if (!ctrl.signal.aborted) setView(res);
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) {
          setError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => ctrl.abort();
  }, [sessionId, path, given, file.path, file.rev, startLine, endLine, diff]);

  const displayPath = view?.displayPath ?? path;
  const lineBadge =
    startLine !== undefined
      ? endLine && endLine !== startLine
        ? `L${startLine}–${endLine}`
        : `L${startLine}`
      : undefined;

  const openFull =
    viewer && path
      ? () =>
          viewer.openFile({
            path,
            startLine: hi.startLine ?? startLine,
            endLine: hi.endLine ?? endLine,
            ...(diff ? { diff } : rev ? { rev } : {}),
          })
      : undefined;

  return (
    <figure
      data-code-card=""
      data-file={path && !isStatic ? fileKey(file) : undefined}
      {...stylex.props(codeCard.frame, styles.card)}
    >
      <div {...stylex.props(codeCard.header)}>
        <CodeCardPath
          path={displayPath || "Excerpt"}
          title={displayPath ? `Open full file: ${displayPath}` : undefined}
          onOpen={openFull}
        >
          {lineBadge && <span {...stylex.props(styles.rangeBadge)}>{lineBadge}</span>}
          {view?.revision && <RevisionBadge revision={view.revision} />}
          {view?.diff && <DiffBadge diff={view.diff} />}
        </CodeCardPath>

        <div {...stylex.props(codeCard.actions)}>
          {view?.kind === "code" && view.language !== "text" && (
            <span {...stylex.props(codeCard.lang)}>{view.language}</span>
          )}
          {view?.kind === "code" && (
            <CodeActions
              wrap={wrap}
              onToggleWrap={toggleWrap}
              text={view.raw}
              label="Copy excerpt"
              linesShowText
            />
          )}
          {openFull && (
            <IconButton variant="quiet" icon="external" label="Open full file" onClick={openFull} />
          )}
        </div>
      </div>

      {error && <div {...stylex.props(codeCard.status)}>{error}</div>}
      {!error && !view && <div {...stylex.props(codeCard.status)}>Loading excerpt…</div>}

      {view?.kind === "code" && (
        <div {...stylex.props(styles.body)}>
          <SourceView lines={view.lines} place={place} wrap={wrap} />
        </div>
      )}

      {view && view.kind !== "code" && (
        <div {...stylex.props(codeCard.status)}>
          Non-text file ({view.kind})
          {!isStatic && " — click the header to open in the file viewer."}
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
    backgroundColor: theme.surface,
  },
  rangeBadge: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
    flexShrink: 0,
  },
  body: {
    backgroundColor: theme.canvas,
    maxHeight: sizes.codeHeight,
    overflowX: "auto",
    overflowY: "auto",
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
