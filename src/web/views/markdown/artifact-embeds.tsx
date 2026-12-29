/** Artifacts and workspace files shown in a message: diagrams, images, media, and file cards. */
import * as stylex from "@stylexjs/stylex";
import { type ComponentProps, type MouseEvent, useContext, useState } from "react";
import { isSvgDiagram, type SvgDiagram } from "../../../diagram-next/svg-diagram.ts";
import type { Playable } from "../../../figure/recording.ts";
import { sessionFileUrl } from "../../../protocol/rest-api.ts";
import type { ArtifactEntry, DrawnFigure, MarkdownNode } from "../../../protocol/ws-ui.ts";
import { type FileTarget, parseFileLinkHref } from "../../../shared/file-links.ts";
import { formatBytes } from "../../base/format.ts";
import { looks } from "../../base/style/looks.ts";
import { fontSize, radius, space, theme } from "../../base/style/theme.stylex.ts";
import { targetInDocument, useDocument } from "../../data/files/document-context.ts";
import {
  type FileViewerContextValue,
  useFileViewer,
} from "../../data/files/file-viewer-context.tsx";
import { useArtifact } from "../../data/state/artifact-store.ts";
import { AppIcon } from "../../ui/app-icon.tsx";
import { AnimationFigure } from "../diagram/animation.tsx";
import { DiagramFigure } from "../diagram/diagram.tsx";
import type { StepItem } from "../diagram/step-controls.tsx";
import { artifactDataUrl, parseArtifactHref } from "./artifact-links.ts";
import { StepTextContext } from "./step-text-context.ts";
import { StreamingContext } from "./streaming-context.ts";
import { WideBlock } from "./wide-block.tsx";

interface DiagramSlotProps {
  id: string;
  caption?: string;
  /** What the server compiled from the tag's code blocks in an `.mdx` file; absent for an artifact. */
  drawn?: DrawnFigure;
  /** The tag's source lines in the file it is written in. */
  "data-lines"?: string;
}

/** The drawing's steps, each with its text rendered by the Markdown around the diagram. */
function useSteps(drawing: SvgDiagram | undefined): StepItem[] {
  const render = useContext(StepTextContext);
  return (drawing?.steps ?? []).map((step) => ({
    focus: step.focus,
    content: step.tree ? render(step.tree as MarkdownNode, step.text) : step.text,
  }));
}

/** A document draws only the diagrams its file holds; a message draws the session's. */
export function DiagramSlot(props: DiagramSlotProps) {
  const inDocument = useDocument() !== null;
  if (props.drawn) {
    const { drawn, "data-lines": sourceLines, ...tag } = props;
    return <Figure {...tag} figure={drawn} sourceLines={sourceLines} />;
  }
  if (!inDocument) return <ArtifactDiagram {...props} />;
  return (
    <div {...stylex.props(styles.placeholder)}>
      {`Diagram "${props.id}" is empty in this file.`}
    </div>
  );
}

/** A compiled figure: an animation when it has a script, else a diagram. */
function Figure({
  figure,
  id,
  caption,
  ...source
}: {
  figure: DrawnFigure;
  id: string;
  caption?: string;
  sourceLines?: string;
  /** Of an artifact: the revision shown, and a later one that failed. */
  revision?: number;
  failedRevision?: number;
}) {
  const drawing = isSvgDiagram(figure.compiled) ? figure.compiled : undefined;
  const steps = useSteps(drawing);
  const renderText = useContext(StepTextContext);
  const shared = { ...source, id, caption };
  const playable = figure.animation?.playable as Playable | undefined;
  return (
    <WideBlock>
      {playable ? (
        <AnimationFigure {...shared} playable={playable} renderText={renderText} />
      ) : (
        <DiagramFigure
          {...shared}
          drawing={drawing}
          steps={steps}
          // Only an animation from before recordings lacks one, when its script cannot be recorded.
          {...(figure.animation && {
            note: "This animation could not be played. Ask the agent to submit it again.",
          })}
          stale={source.failedRevision !== undefined}
          diagnostics={figure.diagnostics}
        />
      )}
    </WideBlock>
  );
}

function ArtifactDiagram({ id, caption }: DiagramSlotProps) {
  const isStreaming = useContext(StreamingContext);
  const entry = useArtifact(id);

  if (!entry) {
    return (
      <div {...stylex.props(styles.placeholder)}>
        {isStreaming
          ? `Waiting for diagram "${id}"…`
          : `Diagram "${id}" was not submitted in this session.`}
      </div>
    );
  }
  if (entry.kind !== "diagram") return <FileArtifact entry={entry} caption={caption} />;
  const { compiled, animation, error } = entry;
  return (
    <Figure
      figure={{ compiled, animation, diagnostics: (error ?? entry).diagnostics }}
      id={entry.id}
      caption={caption}
      revision={entry.rev}
      failedRevision={error?.rev}
    />
  );
}

/**
 * A Markdown image. `![caption](artifact:<id>)` shows a session artifact by its kind: a diagram,
 * an image, a player, or a file card; a path into the workspace shows the file as it is now;
 * anything else is a plain URL.
 */
export function ProseImage({
  src,
  alt,
  "data-missing": missing,
  ...rest
}: ComponentProps<"img"> & {
  /** Set in an exported document for a workspace image that could not be read. */
  "data-missing"?: boolean;
}) {
  const viewer = useFileViewer();
  const href = typeof src === "string" ? src.trim() : undefined;
  const id = parseArtifactHref(href);
  if (missing) return <MissingImage path={href ?? ""} />;
  if (id) return <ArtifactImage id={id} caption={alt || undefined} />;
  const file = href?.startsWith("//") ? null : parseFileLinkHref(href);
  if (file && viewer) return <WorkspaceImage sessionId={viewer.sessionId} file={file} alt={alt} />;
  return <img {...rest} src={src} alt={alt} {...stylex.props(styles.image)} />;
}

/** A workspace image, or a note naming the path when it cannot load. */
function WorkspaceImage({
  sessionId,
  file,
  alt,
}: {
  sessionId: string;
  file: FileTarget;
  alt?: string;
}) {
  const { path, rev } = targetInDocument(useDocument(), file);
  const [failed, setFailed] = useState(false);
  if (failed) return <MissingImage path={file.path} />;
  return (
    <img
      src={sessionFileUrl(sessionId, path, rev)}
      alt={alt}
      onError={() => setFailed(true)}
      {...stylex.props(styles.image)}
    />
  );
}

function MissingImage({ path }: { path: string }) {
  return <span {...stylex.props(styles.missingImage)}>{`Image not found: ${path}`}</span>;
}

function ArtifactImage({ id, caption }: { id: string; caption?: string }) {
  const isStreaming = useContext(StreamingContext);
  const entry = useArtifact(id);
  if (!entry) {
    return (
      <div {...stylex.props(styles.placeholder)}>
        {isStreaming
          ? `Waiting for artifact "${id}"…`
          : `Artifact "${id}" was not submitted in this session.`}
      </div>
    );
  }
  if (entry.kind === "diagram") return <DiagramSlot id={id} caption={caption} />;
  return <FileArtifact entry={entry} caption={caption} />;
}

const FILE_CARD_ICONS: Partial<Record<ArtifactEntry["kind"], "page" | "globe" | "file">> = {
  pdf: "page",
  html: "globe",
};

/**
 * A file artifact's stored copy: inline for images and media, a card for PDFs, HTML pages, and
 * other files. A PDF opens in its own tab; the others open in the file side panel.
 */
function FileArtifact({ entry, caption }: { entry: ArtifactEntry; caption?: string }) {
  const viewer = useFileViewer();
  if (!entry.file || !viewer) {
    const message = entry.error?.diagnostics[0]?.message;
    return (
      <div {...stylex.props(styles.placeholder)}>
        {`Artifact "${entry.id}" has no stored file${message ? `: ${message}` : "."}`}
      </div>
    );
  }
  const url = artifactDataUrl(viewer.sessionId, entry);
  if (entry.kind === "image") {
    return (
      <WideBlock>
        <figure {...stylex.props(styles.artifactFigure)}>
          <a href={url} target="_blank" rel="noreferrer" title="Open full size">
            <img
              src={url}
              alt={caption ?? entry.file.name}
              {...stylex.props(styles.artifactImage)}
            />
          </a>
          {caption && <figcaption {...stylex.props(styles.artifactCaption)}>{caption}</figcaption>}
        </figure>
      </WideBlock>
    );
  }
  if (entry.kind === "video") {
    return (
      <WideBlock>
        <figure {...stylex.props(styles.artifactFigure)}>
          <video src={url} controls preload="metadata" {...stylex.props(styles.artifactImage)} />
          {caption && <figcaption {...stylex.props(styles.artifactCaption)}>{caption}</figcaption>}
        </figure>
      </WideBlock>
    );
  }
  if (entry.kind === "audio") {
    return (
      <figure {...stylex.props(styles.artifactBlock)}>
        <audio src={url} controls preload="metadata" {...stylex.props(styles.artifactAudio)} />
        {caption && <figcaption {...stylex.props(styles.artifactCaption)}>{caption}</figcaption>}
      </figure>
    );
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      onClick={openInPanel(viewer, entry)}
      {...stylex.props(styles.artifactBlock, styles.fileCard)}
    >
      <AppIcon name={FILE_CARD_ICONS[entry.kind] ?? "file"} size={16} />
      <span {...stylex.props(looks.truncate, styles.fileCardName)}>
        {caption ?? entry.file.name}
      </span>
      <span {...stylex.props(styles.fileCardMeta)}>{formatBytes(entry.file.size)} · Open</span>
    </a>
  );
}

/** Kinds of file artifacts the side panel shows; the others open in their own tab. */
const PANEL_KINDS: ReadonlySet<ArtifactEntry["kind"]> = new Set(["file", "html", "audio", "video"]);

/** Whether the file side panel shows this artifact. */
export function opensInPanel(entry: ArtifactEntry): boolean {
  return PANEL_KINDS.has(entry.kind) && entry.file !== undefined;
}

/**
 * Click handler that shows a file artifact's stored copy in the file side panel, for the kinds in
 * `PANEL_KINDS`; other kinds, and modified clicks, follow the link's own `href`.
 */
export function openInPanel(
  viewer: FileViewerContextValue,
  entry: ArtifactEntry,
): ((ev: MouseEvent<HTMLAnchorElement>) => void) | undefined {
  const file = entry.file;
  if (!file || !opensInPanel(entry)) return undefined;
  return (ev) => {
    if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    ev.preventDefault();
    viewer.openFile({ path: file.name, artifactId: entry.id });
  };
}

const styles = stylex.create({
  artifactAudio: {
    display: "block",
    width: "100%",
  },
  artifactBlock: {
    gridColumn: "text-start / text-end",
    marginBlock: space.md,
    marginInline: 0,
  },
  artifactCaption: {
    marginTop: space.sm,
    color: theme.textMuted,
    fontSize: fontSize.sm,
  },
  artifactFigure: {
    marginBlock: space.md,
    marginInline: 0,
  },
  artifactImage: {
    display: "block",
    maxWidth: "100%",
    height: "auto",
    borderRadius: radius.md,
  },
  fileCard: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: theme.border, ":hover": theme.borderControl },
    borderRadius: radius.lg,
    color: theme.text,
    textDecoration: "none",
  },
  fileCardMeta: {
    color: theme.textMuted,
    fontSize: fontSize.sm,
  },
  fileCardName: {
    flexGrow: 1,
    minWidth: 0,
  },
  image: {
    maxWidth: "100%",
    height: "auto",
  },
  missingImage: {
    color: theme.textMuted,
    fontSize: fontSize.sm,
  },
  placeholder: {
    gridColumn: "text-start / text-end",
    marginBlock: space.md,
    paddingBlock: space.md,
    paddingInline: space.lg,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: theme.border,
    borderRadius: radius.lg,
    color: theme.textMuted,
    fontSize: fontSize.sm,
  },
});
