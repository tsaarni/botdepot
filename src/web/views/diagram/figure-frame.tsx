/** The frame of a figure in the prose, shared by diagrams and animations: title, card, and caption. */
import * as stylex from "@stylexjs/stylex";
import { type ReactNode, useContext } from "react";
import type { ArtifactDiagnostic, PromptReference } from "../../../protocol/ws-ui.ts";
import { figureTitle } from "../../../shared/figure-title.ts";
import { IdPrefixContext, StaticPageContext } from "../../base/static-page.tsx";
import { focus } from "../../base/style/focus.ts";
import { styled } from "../../base/style/styled.ts";
import {
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
} from "../../base/style/theme.stylex.ts";
import { useDocument } from "../../data/files/document-context.ts";
import { useFileViewer } from "../../data/files/file-viewer-context.tsx";
import { usePromptReferences } from "../../data/prompt-references.ts";
import { AppIcon } from "../../ui/app-icon.tsx";

/** What names a figure and says where it is written. */
interface FigureSource {
  id?: string;
  caption?: string;
  /** The source lines of a figure written in the document around it, such as `12-30`. */
  sourceLines?: string;
}

/** Makes the prompt reference to an element of a figure, or to all of it without `target`. */
type FigureReference = (
  el: Element,
  target?: { elementId: string; label: string },
) => PromptReference;

/** Undefined when the figure has no id or prompts take no references here. */
export function useFigureReference({
  id,
  caption,
  sourceLines,
}: FigureSource): FigureReference | undefined {
  const promptRefs = usePromptReferences();
  const viewer = useFileViewer();
  const document = useDocument();
  if (!id || !promptRefs?.canAttach) return undefined;
  return (el, target) => {
    if (document && sourceLines) {
      const [startLine, endLine] = sourceLines.split("-").map(Number);
      const { path, rev, sessionId, artifactId } = document;
      return {
        kind: "diagram",
        diagramId: id,
        ...(target ?? { label: caption ?? id }),
        file: {
          path,
          startLine,
          endLine,
          ...(rev ? { rev } : {}),
          ...(artifactId ? { artifactId } : {}),
        },
        ...(sessionId ? { fromSessionId: sessionId } : {}),
      };
    }
    const itemId = el.closest<HTMLElement>("[data-item-id]")?.dataset.itemId;
    return {
      kind: "diagram",
      diagramId: id,
      ...(target ?? { label: caption ?? id }),
      ...(itemId ? { itemId } : {}),
      ...(viewer?.sessionId ? { fromSessionId: viewer.sessionId } : {}),
    };
  };
}

export function FigureFrame({
  id,
  caption,
  sourceLines,
  revision,
  failedRevision,
  children,
}: FigureSource & {
  /** The revision shown; the header names it from 2 on. */
  revision?: number;
  /** A later revision that failed to compile, while `revision` stays on screen. */
  failedRevision?: number;
  children: ReactNode;
}) {
  const promptRefs = usePromptReferences();
  const reference = useFigureReference({ id, caption, sourceLines });
  const isStatic = useContext(StaticPageContext);
  const idPrefix = useContext(IdPrefixContext);
  return (
    <figure
      {...(isStatic && { id: id && idPrefix + id.toLowerCase() })}
      data-anchor={id?.toLowerCase()}
      data-figure-id={id}
      data-lines={sourceLines}
      {...stylex.props(styles.figure)}
    >
      {id && (
        <div {...stylex.props(styles.header)}>
          {reference ? (
            <button
              type="button"
              title={`${id}: add to the prompt`}
              onClick={(event) => promptRefs?.attachReference(reference(event.currentTarget))}
              {...stylex.props(styles.title, styles.titleLink, focus.ring)}
            >
              {figureTitle(id)}
            </button>
          ) : (
            <span title={id} {...stylex.props(styles.title)}>
              {figureTitle(id)}
            </span>
          )}
          {failedRevision !== undefined ? (
            <span {...stylex.props(styles.revision, styles.failed)}>
              <AppIcon name="warning" size={12} />
              Revision {failedRevision} failed
            </span>
          ) : (
            revision !== undefined &&
            revision > 1 && <span {...stylex.props(styles.revision)}>Revision {revision}</span>
          )}
        </div>
      )}
      <div {...styled("figure-card", styles.card)}>
        <div {...styled("figure-scroll", styles.body)}>{children}</div>
      </div>
      {caption && <figcaption {...stylex.props(styles.caption)}>{caption}</figcaption>}
    </figure>
  );
}

/** In place of a figure that cannot show: its errors, so the reader sees why. */
export function FailedFigure({ diagnostics }: { diagnostics: ArtifactDiagnostic[] }) {
  return (
    <div {...stylex.props(styles.failedBody)}>
      This figure cannot be shown.
      {diagnostics.length > 0 && (
        <ul aria-label="Diagnostics" {...stylex.props(styles.failedList)}>
          {diagnostics.map((d, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: Diagnostics can repeat.
            <li key={i}>
              <code>{d.code}</code> {d.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A short remark about the figure above it, inside the card. */
export function FigureNote({ children }: { children: ReactNode }) {
  return <div {...stylex.props(styles.failedBody)}>{children}</div>;
}

const styles = stylex.create({
  /** The title above the card and the caption below it sit on the page, so the card holds only the drawing. */
  figure: {
    marginBlock: space.md,
    marginInline: 0,
  },
  card: {
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.lg,
    overflow: "hidden",
  },
  body: {
    padding: space.lg,
    overflowX: "auto",
    "--figure-bg": theme.surface,
  },
  /** The title names the figure the way the user and the agent refer to it; the revision sits at the card's right edge. */
  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "baseline",
    gap: space.md,
    marginBottom: space.sm,
    fontFamily: theme.sans,
    lineHeight: lineHeight.tight,
  },
  title: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontSize: fontSize.sm,
    fontWeight: fontWeight.regular,
    color: theme.text,
  },
  /** Looks like the plain title; clicking adds the figure as a chip to the prompt. */
  titleLink: {
    paddingBlock: 0,
    paddingInline: 0,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: "transparent",
    fontFamily: "inherit",
    lineHeight: "inherit",
    textAlign: "start",
    cursor: "pointer",
  },
  caption: {
    maxWidth: sizes.textWidth,
    marginTop: space.sm,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
    color: theme.textMuted,
  },
  revision: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    flexShrink: 0,
    whiteSpace: "nowrap",
    fontSize: fontSize.xs,
    color: theme.textMuted,
  },
  failed: {
    color: theme.warning,
  },
  failedBody: {
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
    color: theme.textMuted,
  },
  failedList: {
    marginTop: space.sm,
    marginBottom: 0,
    paddingInlineStart: space.lg,
  },
});
