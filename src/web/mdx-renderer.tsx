/** Progressive MDX + Markdown assistant renderer with breakout grid and live `<Diagram />`. */

import * as stylex from "@stylexjs/stylex";
import { type Components, toJsxRuntime } from "hast-util-to-jsx-runtime";
import {
  Children,
  Component,
  type ComponentProps,
  createContext,
  createElement,
  isValidElement,
  type MouseEvent,
  memo,
  type ReactNode,
  useContext,
  useMemo,
  useState,
} from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import Markdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { CompiledDiagram } from "../diagram/drawing.ts";
import { type HighlightedLine, sessionFileUrl } from "../protocol/rest-api.ts";
import type {
  ArtifactDiagnostic,
  ArtifactEntry,
  CompiledBlock,
  SessionStatus,
} from "../protocol/ws-ui.ts";
import { splitMarkdownBlocks } from "../shared/blocks.ts";
import { parseUiSpotHref } from "../shared/ui-spots.ts";
import { headingSlug } from "./anchors.ts";
import { artifactDataUrl, parseArtifactHref } from "./artifact-links.ts";
import { useArtifact } from "./artifact-store.ts";
import { PresenceDot } from "./chat/presence-dot.tsx";
import { Columns, Panel } from "./components/alternatives.tsx";
import { codeCard } from "./components/code-card.tsx";
import { Excerpt } from "./components/excerpt.tsx";
import { FileTree } from "./components/file-tree.tsx";
import { formatBytes } from "./components/file-view.tsx";
import { SourceView } from "./components/source-view.tsx";
import {
  WalkthroughLinkContext,
  WalkthroughList,
  walkthroughSteps,
} from "./components/walkthrough-list.tsx";
import { AppIcon } from "./controls/app-icon.tsx";
import { IconAction } from "./controls/icon-action.tsx";
import { looks } from "./controls/looks.ts";
import { DiagramFigure, Step } from "./diagram/diagram.tsx";
import { targetRange } from "./file-links.ts";
import {
  type FileViewerContextValue,
  parseFileLinkHref,
  useFileViewer,
} from "./file-viewer-context.tsx";
import { hoveredCodeLink } from "./hovered-code-link.ts";
import { Blockquote } from "./prose/blockquote.tsx";
import { Breakout } from "./prose/breakout.tsx";
import type { Breakout as FlowBreakout } from "./prose/flow.tsx";
import { styled } from "./style/styled.ts";
import {
  fontSize,
  fontWeight,
  letterSpacing,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
} from "./style/theme.stylex.ts";
import { jumpToAnchor } from "./timeline-jump.ts";
import { useUiSpotlight } from "./ui-spotlight.tsx";
import { useCopy } from "./use-copy.ts";
import { useWrap } from "./wrap-preference.ts";

/** A diagram drawn from a file's own `draw`: its drawing (null when it failed) and diagnostics. */
interface InlineDrawing {
  compiled: CompiledDiagram | null;
  diagnostics: ArtifactDiagnostic[];
}

interface DiagramSlotProps {
  id: string;
  caption?: string;
  build?: boolean;
  debug?: boolean;
  /** The server drew this diagram from the `draw` in an `.mdx` file; absent for an artifact. */
  drawn?: InlineDrawing;
  children?: ReactNode;
}

const StreamingContext = createContext(false);

const emptyFailedDiagram: CompiledDiagram = {
  ok: false,
  viewBox: { x: 0, y: 0, width: 0, height: 0 },
  nodes: [],
  edges: [],
  enclosures: [],
  frames: [],
  legend: [],
  diagnostics: [],
  groups: {},
  icons: {},
};

function DiagramSlot(props: DiagramSlotProps) {
  return props.drawn ? (
    <InlineDiagram {...props} drawn={props.drawn} />
  ) : (
    <ArtifactDiagram {...props} />
  );
}

/** A diagram the file draws itself; it has no revisions. */
function InlineDiagram({
  id,
  caption,
  build,
  debug,
  drawn,
  children,
}: DiagramSlotProps & { drawn: InlineDrawing }) {
  return (
    <WideBlock>
      <DiagramFigure
        drawing={drawn.compiled ?? emptyFailedDiagram}
        id={id}
        caption={caption}
        revision={1}
        build={build}
        debug={debug}
        diagnostics={drawn.diagnostics}
      >
        {drawn.compiled && children}
      </DiagramFigure>
    </WideBlock>
  );
}

function ArtifactDiagram({ id, caption, build, debug, children }: DiagramSlotProps) {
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

  const activeDiagnostics = entry.error ? entry.error.diagnostics : entry.diagnostics;
  const displayCaption = caption ?? entry.caption;

  return (
    <WideBlock>
      {entry.compiled ? (
        <DiagramFigure
          drawing={entry.compiled as CompiledDiagram}
          id={entry.id}
          caption={displayCaption}
          revision={entry.rev}
          failedRevision={entry.error?.rev}
          build={build}
          debug={debug}
          stale={Boolean(entry.error)}
          diagnostics={activeDiagnostics}
        >
          {children}
        </DiagramFigure>
      ) : (
        <DiagramFigure
          drawing={emptyFailedDiagram}
          id={entry.id}
          caption={displayCaption}
          revision={entry.rev}
          failedRevision={entry.error?.rev}
          diagnostics={activeDiagnostics}
        />
      )}
    </WideBlock>
  );
}

/**
 * A Markdown image. `![caption](artifact:<id>)` shows a session artifact by its kind: a diagram,
 * an image, a player, or a file card; any other source is an ordinary image.
 */
/**
 * An `artifact:` image shows the submitted copy; a path into the workspace shows the file as it is
 * now; anything else is a plain URL.
 */
function ProseImage({ src, alt, ...rest }: ComponentProps<"img">) {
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
  path,
  alt,
}: {
  sessionId: string;
  path: string;
  alt?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return <span {...stylex.props(styles.missingImage)}>{`Image not found: ${path}`}</span>;
  }
  return (
    <img
      src={sessionFileUrl(sessionId, path)}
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
  const label = caption ?? entry.caption;
  if (entry.kind === "image") {
    return (
      <WideBlock>
        <figure {...stylex.props(styles.artifactFigure)}>
          <a href={url} target="_blank" rel="noreferrer" title="Open full size">
            <img src={url} alt={label ?? entry.file.name} {...stylex.props(styles.artifactImage)} />
          </a>
          {label && <figcaption {...stylex.props(styles.artifactCaption)}>{label}</figcaption>}
        </figure>
      </WideBlock>
    );
  }
  if (entry.kind === "video") {
    return (
      <WideBlock>
        <figure {...stylex.props(styles.artifactFigure)}>
          <video src={url} controls preload="metadata" {...stylex.props(styles.artifactImage)} />
          {label && <figcaption {...stylex.props(styles.artifactCaption)}>{label}</figcaption>}
        </figure>
      </WideBlock>
    );
  }
  if (entry.kind === "audio") {
    return (
      <figure {...stylex.props(styles.artifactBlock)}>
        <audio src={url} controls preload="metadata" {...stylex.props(styles.artifactAudio)} />
        {label && <figcaption {...stylex.props(styles.artifactCaption)}>{label}</figcaption>}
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
      <span {...stylex.props(looks.truncate, styles.fileCardName)}>{label ?? entry.file.name}</span>
      <span {...stylex.props(styles.fileCardMeta)}>{formatBytes(entry.file.size)} · Open</span>
    </a>
  );
}

/** Inline content that starts the message's first paragraph, such as a recipient chip. */
const LeadContext = createContext<ReactNode>(null);

/**
 * Block starts that render no paragraph: ATX headings, quotes, tables, HTML or MDX tags, list
 * items, fences, thematic breaks, images, and display math. Inline `**bold**`, `*em*`, and
 * `` `code` `` still start a paragraph.
 */
const NON_PARAGRAPH_START = /^\s*(?:#|>|\||<|[*+-]\s|\d+[.)]\s|```|~~~|(?:[-*_]\s*){3,}$|!\[|\$\$)/;
/** A setext heading: text underlined with `===` or `---`. */
const SETEXT_UNDERLINE = /\n\s*(?:=+|-+)\s*$/;

/** Whether a Markdown block is a plain paragraph, which a lead can start inline. */
function isParagraphBlock(raw: string | undefined): boolean {
  return Boolean(raw) && !NON_PARAGRAPH_START.test(raw ?? "") && !SETEXT_UNDERLINE.test(raw ?? "");
}

/** A paragraph; one that holds only an artifact image yields to the block the image shows. */
function ProseParagraph({ children, ...props }: ComponentProps<"p">) {
  const lead = useContext(LeadContext);
  const parts = Children.toArray(children);
  const only = parts.length === 1 ? parts[0] : undefined;
  if (isValidElement<{ src?: unknown }>(only) && typeof only.props.src === "string") {
    if (parseArtifactHref(only.props.src)) return <>{children}</>;
  }
  return (
    <p {...props} {...stylex.props(styles.p)}>
      {lead}
      {lead && " "}
      {children}
    </p>
  );
}

/**
 * Click handler that shows a generic file artifact's stored copy in the file side panel; other
 * kinds, and modified clicks, follow the link's own `href`.
 */
function openInPanel(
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

/** A link to `artifact:<id>`: opens a file artifact's stored copy in the side panel or a new tab. */
function ArtifactLink({ id, children }: { id: string; children?: ReactNode }) {
  const viewer = useFileViewer();
  const entry = useArtifact(id);
  if (!entry?.file || !viewer) return <span>{children}</span>;
  return (
    <a
      href={artifactDataUrl(viewer.sessionId, entry)}
      target="_blank"
      rel="noreferrer"
      onClick={openInPanel(viewer, entry)}
      {...stylex.props(styles.a)}
    >
      {children}
    </a>
  );
}

/** True inside a tab or column panel, whose container already sizes and spaces the block. */
const NestedBlockContext = createContext(false);

/**
 * A wide block in the reply: it sits on the breakout track and snaps its width with `Breakout`.
 * Inside a tab or column panel it fills the panel instead, directly under the tab strip.
 */
function WideBlock({ children }: { children: ReactNode }) {
  const nested = useContext(NestedBlockContext);
  if (nested) return <div {...stylex.props(styles.nested)}>{children}</div>;
  return (
    <div {...stylex.props(styles.breakout)}>
      <Breakout>{children}</Breakout>
    </div>
  );
}

/** Preserve host file links (`file://`, workspace paths) alongside `react-markdown`'s safe defaults. */
function transformMarkdownUrl(url: string): string {
  if (parseFileLinkHref(url) || parseArtifactHref(url)) return url;
  return defaultUrlTransform(url);
}

function ProseLink({ href, children, ...rest }: ComponentProps<"a">) {
  const viewer = useFileViewer();
  const spotlight = useUiSpotlight();
  const walkthroughHref = useContext(WalkthroughLinkContext);
  const trimmedHref = href?.trim();
  const uiSpot = parseUiSpotHref(trimmedHref);
  const artifactId = parseArtifactHref(trimmedHref);

  if (artifactId) return <ArtifactLink id={artifactId}>{children}</ArtifactLink>;

  if (uiSpot && spotlight) {
    return (
      <a
        {...rest}
        href={trimmedHref}
        onMouseEnter={() => spotlight.previewSpot(uiSpot)}
        onMouseLeave={() => spotlight.previewSpot(null)}
        onFocus={() => spotlight.previewSpot(uiSpot)}
        onBlur={() => spotlight.previewSpot(null)}
        onClick={(ev) => {
          if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
          ev.preventDefault();
          spotlight.flashSpot(uiSpot);
        }}
        {...stylex.props(styles.a)}
      >
        {children}
      </a>
    );
  }

  if (trimmedHref?.startsWith("#") && trimmedHref.length > 1) {
    return (
      <a
        {...rest}
        href={trimmedHref}
        onClick={(ev) => {
          if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
          ev.preventDefault();
          jumpToAnchor(ev.currentTarget, trimmedHref);
        }}
        {...stylex.props(styles.a)}
      >
        {children}
      </a>
    );
  }

  const fileTarget = parseFileLinkHref(href);

  if (fileTarget && viewer) {
    const current = walkthroughHref !== undefined && walkthroughHref === href;
    const range = targetRange(fileTarget);
    const place = range
      ? {
          path: fileTarget.path,
          ...range,
          ...(fileTarget.rev ? { rev: fileTarget.rev } : {}),
          ...(fileTarget.diff ? { diff: fileTarget.diff } : {}),
        }
      : null;
    return (
      <a
        {...rest}
        href={href}
        onMouseEnter={place ? () => hoveredCodeLink.set(place) : undefined}
        onMouseLeave={place ? () => hoveredCodeLink.set(null) : undefined}
        onFocus={place ? () => hoveredCodeLink.set(place) : undefined}
        onBlur={place ? () => hoveredCodeLink.set(null) : undefined}
        onClick={(ev) => {
          if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
          ev.preventDefault();
          viewer.openFile(fileTarget);
        }}
        aria-current={current ? "location" : undefined}
        title={
          fileTarget.diff
            ? `Changes ${fileTarget.diff}`
            : fileTarget.rev
              ? `At git revision ${fileTarget.rev}`
              : undefined
        }
        {...stylex.props(styles.a, current && styles.aCurrent)}
      >
        {(fileTarget.diff || fileTarget.rev) && (
          <span {...stylex.props(styles.linkIcon)}>
            <AppIcon name={fileTarget.diff ? "compare" : "commit"} size={12} />
          </span>
        )}
        {children}
      </a>
    );
  }

  return (
    <a {...rest} href={href} target="_blank" rel="noreferrer" {...stylex.props(styles.a)}>
      {children}
    </a>
  );
}

interface FencedPreProps extends ComponentProps<"pre"> {
  "data-language"?: string;
  "data-source-lines"?: string;
  "data-raw-code"?: string;
}

function FencedCodeBlock({
  "data-language": language,
  "data-source-lines": sourceLinesJson,
  "data-raw-code": rawCode,
  children,
  ...rest
}: FencedPreProps) {
  const [copied, copy] = useCopy();
  const [wrap, toggleWrap] = useWrap(language);

  const lines = useMemo<HighlightedLine[] | null>(() => {
    if (!sourceLinesJson) return null;
    try {
      return JSON.parse(sourceLinesJson) as HighlightedLine[];
    } catch {
      return null;
    }
  }, [sourceLinesJson]);

  if (!lines) {
    return (
      <WideBlock>
        <pre {...rest} {...stylex.props(styles.pre)}>
          {children}
        </pre>
      </WideBlock>
    );
  }

  function handleCopy() {
    if (!rawCode) return;
    copy(rawCode);
  }

  return (
    <WideBlock>
      <div {...styled("code-block", codeCard.frame, styles.codeCard)}>
        <div {...stylex.props(codeCard.header)}>
          <span {...stylex.props(codeCard.lang)}>
            {language && language !== "text" ? language : "text"}
          </span>
          <div {...stylex.props(codeCard.actions)}>
            <IconAction
              icon="wrap"
              label={wrap ? "Unwrap lines" : "Wrap lines"}
              pressed={wrap}
              onClick={toggleWrap}
            />
            {rawCode && (
              <IconAction
                icon={copied ? "check" : "copy"}
                label={copied ? "Copied" : "Copy code"}
                onClick={handleCopy}
              />
            )}
          </div>
        </div>
        <div {...stylex.props(styles.codeCardBody)}>
          <SourceView lines={lines} showLineNumbers={false} wrap={wrap} />
        </div>
      </div>
    </WideBlock>
  );
}

function ProseTable(props: ComponentProps<"table">) {
  return (
    <WideBlock>
      <div {...stylex.props(styles.tableWrap)}>
        <table {...props} {...stylex.props(styles.table)} />
      </div>
    </WideBlock>
  );
}

function BreakoutExcerpt(props: ComponentProps<typeof Excerpt>) {
  return (
    <WideBlock>
      <Excerpt {...props} />
    </WideBlock>
  );
}

/** A JSON array the server computed for a prop, or undefined when it is missing or not an array. */
function parseList<T>(json: string | undefined): T[] | undefined {
  if (!json) return undefined;
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? (value as T[]) : undefined;
  } catch {
    return undefined;
  }
}

/** A `<FileTree>`; the server sends its `entries` as JSON. */
function BreakoutFileTree({ entries }: { entries?: string }) {
  return (
    <WideBlock>
      <FileTree entries={parseList(entries)} />
    </WideBlock>
  );
}

/** A `<Columns>`; the server sends its `labels` as JSON. */
function BreakoutColumns({
  labels,
  ...props
}: Omit<ComponentProps<typeof Columns>, "labels"> & { labels?: string }) {
  return (
    <WideBlock>
      <NestedBlockContext value={true}>
        <Columns {...props} labels={parseList(labels)} />
      </NestedBlockContext>
    </WideBlock>
  );
}

/**
 * Alerts use the shared `Blockquote`, restyled from this container: it clips off their rail and
 * lightens their tint. A plain quote keeps the reply's paragraph rhythm instead of the roomier
 * document spacing.
 */
function ProseBlockquote(props: ComponentProps<typeof Blockquote>) {
  return (
    <div {...stylex.props(styles.textBlock, props["data-alert"] && [styles.alert, alertTints])}>
      {props["data-alert"] ? (
        <Blockquote {...props} />
      ) : (
        <blockquote {...props} {...stylex.props(styles.quote)} />
      )}
    </div>
  );
}

/** Flow (in column panels) lets blocks with this flag use the full panel width. */
for (const wide of [DiagramSlot, FencedCodeBlock, ProseTable, BreakoutExcerpt, BreakoutFileTree]) {
  (wide as typeof wide & FlowBreakout).breakout = true;
}

/** Extract plain text from React heading children to build a `data-anchor` slug. */
function nodeText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (node && typeof node === "object" && "props" in node) {
    return nodeText((node as { props?: { children?: ReactNode } }).props?.children);
  }
  return "";
}

function headingAnchor(children: ReactNode): string | undefined {
  const slug = headingSlug(nodeText(children));
  return slug || undefined;
}

const proseComponents = {
  h1: (props: ComponentProps<"h1">) => (
    <h1 {...props} data-anchor={headingAnchor(props.children)} {...stylex.props(styles.h1)} />
  ),
  h2: (props: ComponentProps<"h2">) => (
    <h2 {...props} data-anchor={headingAnchor(props.children)} {...stylex.props(styles.h2)} />
  ),
  h3: (props: ComponentProps<"h3">) => (
    <h3 {...props} data-anchor={headingAnchor(props.children)} {...stylex.props(styles.h3)} />
  ),
  h4: (props: ComponentProps<"h4">) => (
    <h4 {...props} data-anchor={headingAnchor(props.children)} {...stylex.props(styles.h3)} />
  ),
  h5: (props: ComponentProps<"h5">) => (
    <h5 {...props} data-anchor={headingAnchor(props.children)} {...stylex.props(styles.h3)} />
  ),
  h6: (props: ComponentProps<"h6">) => (
    <h6 {...props} data-anchor={headingAnchor(props.children)} {...stylex.props(styles.h3)} />
  ),
  hr: (props: ComponentProps<"hr">) => <hr {...props} {...stylex.props(styles.hr)} />,
  p: ProseParagraph,
  a: ProseLink,
  img: ProseImage,
  ul: (props: ComponentProps<"ul">) => <ul {...props} {...stylex.props(styles.list)} />,
  ol: ProseOrderedList,
  blockquote: ProseBlockquote,
  code: (props: ComponentProps<"code">) => <code {...props} {...stylex.props(styles.code)} />,
  pre: FencedCodeBlock,
  table: ProseTable,
  math: ProseMath,
  th: (props: ComponentProps<"th">) => <th {...props} {...stylex.props(styles.th)} />,
  td: (props: ComponentProps<"td">) => <td {...props} {...stylex.props(styles.td)} />,
};

/**
 * Temml MathML, scaled up to match Inter's x-height; display math is placed on the text
 * column instead of an auto-placed grid cell.
 */
function ProseMath({
  display,
  className,
  ...props
}: {
  display?: string;
  className?: string;
  children?: ReactNode;
}) {
  const block = display === "block";
  const placed = styled(className ?? "", styles.math, block && styles.mathDisplay);
  return createElement("math", { ...props, display, ...placed });
}

const compactComponents = {
  h1: (props: ComponentProps<"h1">) => <p {...props} {...stylex.props(styles.compactHeading)} />,
  h2: (props: ComponentProps<"h2">) => <p {...props} {...stylex.props(styles.compactHeading)} />,
  h3: (props: ComponentProps<"h3">) => <p {...props} {...stylex.props(styles.compactHeading)} />,
  h4: (props: ComponentProps<"h4">) => <p {...props} {...stylex.props(styles.compactHeading)} />,
  h5: (props: ComponentProps<"h5">) => <p {...props} {...stylex.props(styles.compactHeading)} />,
  h6: (props: ComponentProps<"h6">) => <p {...props} {...stylex.props(styles.compactHeading)} />,
  p: (props: ComponentProps<"p">) => <p {...props} {...stylex.props(styles.compactP)} />,
  a: ProseLink,
  ul: (props: ComponentProps<"ul">) => <ul {...props} {...stylex.props(styles.compactList)} />,
  ol: (props: ComponentProps<"ol">) => <ol {...props} {...stylex.props(styles.compactList)} />,
  blockquote: Blockquote,
  code: (props: ComponentProps<"code">) => <code {...props} {...stylex.props(styles.code)} />,
  pre: (props: ComponentProps<"pre">) => <pre {...props} {...stylex.props(styles.pre)} />,
};

/** An inline Lucide icon; the server resolves `name` to the SVG `body` (`rehypeComponents`). */
function ProseIcon({
  body,
  tone,
  spin,
}: {
  name?: string;
  body?: string;
  tone?: string;
  spin?: boolean;
}) {
  if (!body) return null;
  return (
    <span
      aria-hidden="true"
      {...styled(
        "prose-icon",
        styles.inlineIcon,
        tone === "muted" && styles.toneMuted,
        tone === "accent" && styles.toneAccent,
        tone === "success" && styles.toneSuccess,
        tone === "warning" && styles.toneWarning,
        tone === "error" && styles.toneError,
        Boolean(spin) && looks.spin,
      )}
    >
      <svg
        width={14}
        height={14}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        // biome-ignore lint/security/noDangerouslySetInnerHtml: Lucide SVG body resolved on the server.
        dangerouslySetInnerHTML={{ __html: body }}
      />
    </span>
  );
}

const SESSION_STATUSES = new Set<string>([
  "connecting",
  "idle",
  "running",
  "waiting_permission",
  "waiting_input",
  "disconnected",
  "ended",
  "error",
] satisfies SessionStatus[]);

/**
 * A sample presence dot for `status` (a `SessionStatus`, or `unread` for a finished reply not yet
 * seen), so the manual can show the dots. Idle shows an empty slot; an unknown status renders nothing.
 */
function ProseSessionStatus({ status }: { status?: string }) {
  const unread = status === "unread";
  if (!unread && !SESSION_STATUSES.has(status ?? "")) return null;
  return (
    <span aria-hidden="true" {...styled("prose-session-status", styles.inlineDot)}>
      <PresenceDot status={unread ? "idle" : (status as SessionStatus)} unread={unread} />
    </span>
  );
}

/** A numbered list; one where two or more items link to lines in a file becomes a walkthrough once the reply is complete. */
function ProseOrderedList(props: ComponentProps<"ol">) {
  const isStreaming = useContext(StreamingContext);
  const steps = isStreaming ? null : walkthroughSteps(props.children);
  // A hand-written `start` attribute arrives as a string.
  const start = props.start === undefined ? undefined : Number(props.start);
  if (steps) return <WalkthroughList steps={steps} {...(start !== undefined ? { start } : {})} />;
  const count = Children.toArray(props.children).filter(
    (child) => isValidElement(child) && child.type === "li",
  ).length;
  // The browser draws the numbers outside the list, so the indent fits the widest one.
  const digits = String(Math.max(1, (start ?? 1) + count - 1)).length;
  return <ol {...props} {...stylex.props(styles.list, styles.numberedList(digits))} />;
}

const mdxComponents = {
  ...proseComponents,
  Icon: ProseIcon,
  SessionStatus: ProseSessionStatus,
  Diagram: DiagramSlot,
  Step,
  Excerpt: BreakoutExcerpt,
  FileTree: BreakoutFileTree,
  Columns: BreakoutColumns,
  Panel,
};

class BlockErrorBoundary extends Component<
  { fallback: string; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <Markdown
          remarkPlugins={[remarkGfm]}
          urlTransform={transformMarkdownUrl}
          components={proseComponents}
        >
          {this.props.fallback}
        </Markdown>
      );
    }
    return this.props.children;
  }
}

/**
 * A compiled block, rendered from its tree. No evaluator is given, so nothing in the tree can run
 * as code; a tree the renderer cannot handle shows as Markdown.
 */
const CompiledMdxBlock = memo(function CompiledMdxBlock({ block }: { block: CompiledBlock }) {
  const content = useMemo(() => {
    try {
      return toJsxRuntime(block.tree as Parameters<typeof toJsxRuntime>[0], {
        Fragment,
        jsx,
        jsxs,
        components: mdxComponents as Partial<Components>,
        // A component's `style` attribute that is not CSS is left out, not a failed block.
        ignoreInvalidStyle: true,
      });
    } catch {
      return null;
    }
  }, [block.tree]);

  if (!content) {
    return (
      <Markdown
        remarkPlugins={[remarkGfm]}
        urlTransform={transformMarkdownUrl}
        components={proseComponents}
      >
        {block.source}
      </Markdown>
    );
  }

  return <BlockErrorBoundary fallback={block.source}>{content}</BlockErrorBoundary>;
});

/** Compact Markdown for intermediate step narration inside the turn rail (no breakout grid). */
export const CompactMarkdown = memo(function CompactMarkdown({ text }: { text: string }) {
  return (
    <div {...stylex.props(styles.compact)}>
      <Markdown
        remarkPlugins={[remarkGfm]}
        urlTransform={transformMarkdownUrl}
        components={compactComponents}
      >
        {text}
      </Markdown>
    </div>
  );
});

/** Render precompiled file blocks (`.md`, `.mdx`, and tables) in `FileDrawer`. */
export const FileMarkdownBlocks = memo(function FileMarkdownBlocks({
  blocks,
}: {
  blocks: CompiledBlock[];
}) {
  return (
    <div {...styled("prose", styles.prose)}>
      {blocks.map((block) => (
        <CompiledMdxBlock key={block.key} block={block} />
      ))}
    </div>
  );
});

/**
 * A message as Markdown + MDX. `lead` starts the first paragraph inline, or sits on its own line
 * above a message that starts with another block, such as a heading or a list.
 */
export const AssistantMessage = memo(function AssistantMessage({
  text,
  blocks,
  isStreaming,
  lead,
}: {
  text: string;
  blocks?: CompiledBlock[];
  isStreaming: boolean;
  lead?: ReactNode;
}) {
  const compiled = blocks ?? [];
  const rawBlocks = useMemo(() => splitMarkdownBlocks(text), [text]);
  const inlineLead = lead != null && isParagraphBlock(rawBlocks[0]) ? lead : null;
  // An inline lead starts only the first block, so an uncompiled first block renders apart.
  const leadFromTrailing = inlineLead != null && compiled.length === 0;
  const trailingText = useMemo(() => {
    const from = Math.max(compiled.length, leadFromTrailing ? 1 : 0);
    if (from >= rawBlocks.length) return "";
    return rawBlocks.slice(from).join("\n\n");
  }, [compiled.length, rawBlocks, leadFromTrailing]);

  const markdown = (source: string) => (
    <Markdown
      remarkPlugins={[remarkGfm]}
      urlTransform={transformMarkdownUrl}
      components={proseComponents}
    >
      {source}
    </Markdown>
  );

  return (
    <StreamingContext value={isStreaming}>
      <div {...styled("prose", styles.prose)}>
        {lead != null && !inlineLead && <div {...stylex.props(styles.leadLine)}>{lead}</div>}
        {compiled.map((block, i) =>
          i === 0 && inlineLead ? (
            <LeadContext key={block.key} value={inlineLead}>
              <CompiledMdxBlock block={block} />
            </LeadContext>
          ) : (
            <CompiledMdxBlock key={block.key} block={block} />
          ),
        )}
        {leadFromTrailing && (
          <LeadContext value={inlineLead}>{markdown(rawBlocks[0] ?? "")}</LeadContext>
        )}
        {trailingText && markdown(trailingText)}
      </div>
    </StreamingContext>
  );
});

/** Lighter alert tints than the shared defaults; a tip's tint mixes from its title color and stays. */
const alertTints = stylex.createTheme(theme, {
  accentSurface: `color-mix(in srgb, ${theme.accent} 9%, transparent)`,
  warningSurface: `color-mix(in srgb, ${theme.warning} 9%, transparent)`,
  errorSurface: `color-mix(in srgb, ${theme.error} 9%, transparent)`,
});

const styles = stylex.create({
  inlineDot: {
    display: "inline-flex",
    verticalAlign: "middle",
  },
  inlineIcon: {
    display: "inline-flex",
    alignItems: "center",
    verticalAlign: "-2px",
    flexShrink: 0,
  },
  toneMuted: { color: theme.textMuted },
  toneAccent: { color: theme.accent },
  toneSuccess: { color: theme.success },
  toneWarning: { color: theme.warning },
  toneError: { color: theme.error },
  leadLine: {
    gridColumn: "text-start / text-end",
    marginBottom: space.xs,
  },
  prose: {
    display: "grid",
    gridTemplateColumns: `[text-start] min(100%, ${sizes.textWidth}) [text-end] minmax(0, 1fr) [wide-end]`,
    color: theme.textBody,
    fontSize: fontSize.reading,
    lineHeight: lineHeight.relaxed,
    overflowWrap: "break-word",
    minWidth: 0,
  },
  breakout: {
    gridColumn: "text-start / wide-end",
    minWidth: 0,
    marginBlock: space.md,
  },
  nested: {
    minWidth: 0,
    marginTop: space.sm,
  },
  textBlock: {
    gridColumn: "text-start / text-end",
    minWidth: 0,
  },
  // Cuts the shared alert's 3px left rail, which curves with its corners, and keeps the rounded box.
  // As a grid item this container holds the alert's block margins, so the clip skips them; the
  // extra pixel hides the rail's antialiased edge.
  alert: {
    clipPath: `inset(${space.xl} 0 ${space.xl} 4px round ${radius.md})`,
  },
  /** A wide equation scrolls inside the text column instead of widening the reply. */
  /** Math fonts have a smaller x-height than Inter, so math reads a size small at 1em. */
  math: {
    fontSize: "1.15em",
  },
  /**
   * Centered in the text column; a wider equation grows to the right like other wide blocks
   * and scrolls past the frame edge. With the paragraph's bottom margin above, it has 24px
   * on both sides.
   */
  mathDisplay: {
    gridColumn: "text-start / wide-end",
    justifySelf: "start",
    minWidth: `min(100%, ${sizes.textWidth})`,
    maxWidth: "100%",
    overflowX: "auto",
    overflowY: "hidden",
    marginBlock: `${space.md} ${space.xl}`,
  },
  h1: {
    gridColumn: "text-start / text-end",
    marginBlock: `${space.xl} ${space.sm}`,
    color: theme.text,
    fontSize: fontSize.xl,
    fontWeight: fontWeight.semibold,
    lineHeight: lineHeight.snug,
    letterSpacing: letterSpacing.tight,
  },
  h2: {
    gridColumn: "text-start / text-end",
    marginBlock: `${space.xl} ${space.sm}`,
    color: theme.text,
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
    lineHeight: lineHeight.snug,
    letterSpacing: letterSpacing.snug,
  },
  h3: {
    gridColumn: "text-start / text-end",
    marginBlock: `${space.lg} ${space.xs}`,
    color: theme.text,
    fontSize: fontSize.reading,
    fontWeight: fontWeight.semibold,
    lineHeight: lineHeight.snug,
  },
  /** A thematic break: a hairline across the text column, never an auto-placed grid item. */
  hr: {
    gridColumn: "text-start / text-end",
    width: "100%",
    marginBlock: `${space.sm} ${space.lg}`,
    borderWidth: 0,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: theme.border,
  },
  p: {
    gridColumn: "text-start / text-end",
    marginBlock: `0 ${space.md}`,
  },
  a: {
    color: theme.accentStrong,
    textDecoration: { default: "none", ":hover": "underline" },
  },
  // A walkthrough's current link, inside its highlighted item.
  aCurrent: {
    textDecoration: "underline 2px",
    textUnderlineOffset: "3px",
  },
  // Marks a link to a file at a git revision or to its changes, so it reads apart from the file
  // on disk.
  linkIcon: {
    display: "inline-flex",
    verticalAlign: "-0.1em",
    marginInlineEnd: space.xxs,
  },
  image: {
    maxWidth: "100%",
    height: "auto",
  },
  missingImage: {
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
  artifactBlock: {
    gridColumn: "text-start / text-end",
    marginBlock: space.md,
    marginInline: 0,
  },
  artifactAudio: {
    display: "block",
    width: "100%",
  },
  artifactCaption: {
    marginTop: space.sm,
    color: theme.textMuted,
    fontSize: fontSize.sm,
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
  fileCardName: {
    flexGrow: 1,
    minWidth: 0,
  },
  fileCardMeta: {
    color: theme.textMuted,
    fontSize: fontSize.sm,
  },
  /** Nested lists indent by one bullet, so deep items keep most of the column. */
  quote: {
    marginBlock: `0 ${space.md}`,
    marginInline: 0,
    paddingInlineStart: space.md,
    borderLeftWidth: 2,
    borderLeftStyle: "solid",
    borderLeftColor: theme.accentBorder,
    color: theme.textMuted,
  },
  list: {
    gridColumn: "text-start / text-end",
    marginBlock: `0 ${space.md}`,
    paddingInlineStart: space.lg,
  },
  numberedList: (digits: number) => ({
    paddingInlineStart: `calc(${digits}ch + ${space.lg})`,
  }),
  code: {
    fontFamily: theme.mono,
    fontSize: "0.875em",
    backgroundColor: theme.surfaceRaised,
    color: theme.text,
    paddingBlock: 0,
    paddingInline: space.xs,
    borderRadius: radius.sm,
  },
  pre: {
    margin: 0,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.lg,
    padding: space.md,
    overflowX: "auto",
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
    minWidth: 0,
  },
  codeCard: {
    backgroundColor: theme.surface,
    minWidth: 0,
  },
  codeCardBody: {
    backgroundColor: theme.canvas,
    overflowX: "auto",
  },
  tableWrap: {
    overflowX: "auto",
    minWidth: 0,
  },
  table: {
    borderCollapse: "collapse",
    width: "100%",
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
    fontVariantNumeric: "tabular-nums",
  },
  th: {
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: theme.borderStrong,
    color: theme.text,
    fontWeight: fontWeight.semibold,
    paddingBlock: space.sm,
    paddingInline: space.md,
    textAlign: "left",
    whiteSpace: "nowrap",
  },
  td: {
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: theme.border,
    paddingBlock: space.sm,
    paddingInline: space.md,
    textAlign: "left",
    verticalAlign: "top",
  },
  compact: {
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
    minWidth: 0,
  },
  compactP: {
    marginBlock: 0,
  },
  compactHeading: {
    marginBlock: 0,
    color: theme.text,
    fontWeight: fontWeight.semibold,
  },
  compactList: {
    marginBlock: 0,
    paddingInlineStart: space.lg,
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
