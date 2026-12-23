/** Artifacts and workspace files shown in a message: diagrams, images, media, and file cards. */
import * as stylex from "@stylexjs/stylex";
import { type ComponentProps, type MouseEvent, useContext, useState } from "react";
import { isSvgDiagram, type SvgDiagram } from "../../../diagram-next/svg-diagram.ts";
import { sessionFileUrl } from "../../../protocol/rest-api.ts";
import type {
  AnimationScene,
  ArtifactDiagnostic,
  ArtifactEntry,
  MarkdownNode,
} from "../../../protocol/ws-ui.ts";
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { looks } from "../../base/controls/looks.ts";
import { formatBytes } from "../../base/format.ts";
import { fontSize, radius, space, theme } from "../../base/style/theme.stylex.ts";
import { targetInDocument, useDocument } from "../../data/files/document-context.ts";
import {
  type FileViewerContextValue,
  useFileViewer,
} from "../../data/files/file-viewer-context.tsx";
import { useArtifact } from "../../data/state/artifact-store.ts";
import { AnimationFigure } from "../diagram/animation.tsx";
import { DiagramFigure } from "../diagram/diagram.tsx";
import type { StepItem } from "../diagram/step-controls.tsx";
import { artifactDataUrl, parseArtifactHref } from "./artifact-links.ts";
import { StepTextContext } from "./step-text-context.ts";
import { StreamingContext } from "./streaming-context.ts";
import { WideBlock } from "./wide-block.tsx";

/** A diagram compiled from a file's own `source`: its drawing (null when it failed) and diagnostics. */
interface InlineDrawing {
  compiled: unknown;
  diagnostics: ArtifactDiagnostic[];
}

interface DiagramSlotProps {
  id: string;
  caption?: string;
  /** The server compiled this diagram from the fenced JSON in an `.mdx` file; absent for an artifact. */
  drawn?: InlineDrawing;
  /** The tag's source lines in the file it is written in. */
  "data-lines"?: string;
}

/** The drawing of a compiled diagram, or undefined when there is none to show. */
const drawingOf = (compiled: unknown) => (isSvgDiagram(compiled) ? compiled : undefined);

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
  if (props.drawn) return <InlineDiagram {...props} drawn={props.drawn} />;
  if (!inDocument) return <ArtifactDiagram {...props} />;
  return (
    <div {...stylex.props(styles.placeholder)}>
      {`The file holds no JSON for diagram "${props.id}".`}
    </div>
  );
}

/** A diagram the file compiles itself; it has no revisions. */
function InlineDiagram({
  id,
  caption,
  drawn,
  "data-lines": sourceLines,
}: DiagramSlotProps & { drawn: InlineDrawing }) {
  const drawing = drawingOf(drawn.compiled);
  const steps = useSteps(drawing);
  return (
    <WideBlock>
      <DiagramFigure
        drawing={drawing}
        id={id}
        caption={caption}
        steps={steps}
        sourceLines={sourceLines}
        diagnostics={drawn.diagnostics}
      />
    </WideBlock>
  );
}

/** An animation runs only where its file is shown; a message has no script for it. */
export function AnimationSlot({
  id,
  caption,
  scene,
  "data-lines": sourceLines,
}: {
  id: string;
  caption?: string;
  /** What the server read from the tag's fences in an `.mdx` file. */
  scene?: AnimationScene;
  "data-lines"?: string;
}) {
  const inDocument = useDocument() !== null;
  if (!scene)
    return (
      <div {...stylex.props(styles.placeholder)}>
        {inDocument
          ? `Animation "${id}" holds no script.`
          : "Animations run only in .mdx documents."}
      </div>
    );
  return (
    <WideBlock>
      <AnimationFigure scene={scene} id={id} caption={caption} sourceLines={sourceLines} />
    </WideBlock>
  );
}

function ArtifactDiagram({ id, caption }: DiagramSlotProps) {
  const isStreaming = useContext(StreamingContext);
  const entry = useArtifact(id);
  const drawing = entry?.kind === "diagram" ? drawingOf(entry.compiled) : undefined;
  const steps = useSteps(drawing);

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

  return (
    <WideBlock>
      <DiagramFigure
        drawing={drawing}
        id={entry.id}
        caption={caption}
        revision={entry.rev}
        failedRevision={entry.error?.rev}
        steps={steps}
        stale={Boolean(entry.error)}
        diagnostics={entry.error ? entry.error.diagnostics : entry.diagnostics}
      />
    </WideBlock>
  );
}

/**
 * A Markdown image. `![caption](artifact:<id>)` shows a session artifact by its kind: a diagram,
 * an image, a player, or a file card; a path into the workspace shows the file as it is now;
 * anything else is a plain URL.
 */
export function ProseImage({ src, alt, ...rest }: ComponentProps<"img">) {
  const viewer = useFileViewer();
  const href = typeof src === "string" ? src.trim() : undefined;
  const id = parseArtifactHref(href);
  if (id) return <ArtifactImage id={id} caption={alt || undefined} />;
  if (href && viewer && !/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) {
    return <WorkspaceImage sessionId={viewer.sessionId} path={href} alt={alt} />;
  }
  return <img {...rest} src={src} alt={alt} {...stylex.props(styles.image)} />;
}

/** A workspace image, or a note naming the path when it cannot load. */
function WorkspaceImage({
  sessionId,
  path: written,
  alt,
}: {
  sessionId: string;
  path: string;
  alt?: string;
}) {
  const { path, rev } = targetInDocument(useDocument(), { path: written });
  const [failed, setFailed] = useState(false);
  if (failed) {
    return <span {...stylex.props(styles.missingImage)}>{`Image not found: ${written}`}</span>;
  }
  return (
    <img
      src={sessionFileUrl(sessionId, path, rev)}
      alt={alt}
      onError={() => setFailed(true)}
      {...stylex.props(styles.image)}
    />
  );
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
 * other files. An HTML page opens in its own tab, away from BotDepot's styles; other files open
 * in the file side panel.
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

/**
 * Click handler that shows a generic file artifact's stored copy in the file side panel; other
 * kinds, and modified clicks, follow the link's own `href`.
 */
export function openInPanel(
  viewer: FileViewerContextValue,
  entry: ArtifactEntry,
): ((ev: MouseEvent<HTMLAnchorElement>) => void) | undefined {
  const file = entry.file;
  if (entry.kind !== "file" || !file) return undefined;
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
