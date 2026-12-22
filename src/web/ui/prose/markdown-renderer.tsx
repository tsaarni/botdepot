/** Compiled Markdown in the browser: prose elements, code blocks, links, and the block tree of a message or file. */

import * as stylex from "@stylexjs/stylex";
import { type Components, toJsxRuntime } from "hast-util-to-jsx-runtime";
import {
  Children,
  Component,
  type ComponentProps,
  createElement,
  isValidElement,
  memo,
  type ReactNode,
  useContext,
  useMemo,
} from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import type { HighlightedDiffResponse, HighlightedLine } from "../../../protocol/rest-api.ts";
import type { CompiledBlock, MarkdownNode, SessionStatus } from "../../../protocol/ws-ui.ts";
import type { MarkdownComponentName } from "../../../shared/markdown-components.ts";
import { parseUiSpotHref } from "../../../shared/ui-spots.ts";
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { IconAction } from "../../base/controls/icon-action.tsx";
import { looks } from "../../base/controls/looks.ts";
import { canCopy, copyLabel, useCopy } from "../../base/controls/use-copy.ts";
import { styled } from "../../base/style/styled.ts";
import {
  fontSize,
  fontWeight,
  letterSpacing,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
} from "../../base/style/theme.stylex.ts";
import { parseFileLinkHref, targetRange } from "../../data/files/file-links.ts";
import { useFileViewer } from "../../data/files/file-viewer-context.tsx";
import { hoveredCodeLink } from "../../data/files/hovered-code-link.ts";
import { useArtifact } from "../../data/state/artifact-store.ts";
import { useWrap } from "../../data/state/wrap-preference.ts";
import { codeCard } from "../components/code-card.tsx";
import { DiffCard } from "../components/diff-view.tsx";
import { Excerpt } from "../components/excerpt.tsx";
import { PresenceDot } from "../components/presence-dot.tsx";
import { SourceView } from "../components/source-view.tsx";
import { useUiSpotlight } from "../components/ui-spotlight.tsx";
import {
  WalkthroughLinkContext,
  WalkthroughList,
  walkthroughSteps,
} from "../components/walkthrough-list.tsx";
import { Columns, Panel } from "./alternatives.tsx";
import { headingSlug } from "./anchors.ts";
import { DiagramSlot, openInPanel, ProseImage } from "./artifact-embeds.tsx";
import { artifactDataUrl, parseArtifactHref } from "./artifact-links.ts";
import { Blockquote } from "./blockquote.tsx";
import { FileTree } from "./file-tree.tsx";
import type { Breakout as FlowBreakout } from "./flow.tsx";
import { StepTextContext } from "./step-text-context.ts";
import { StreamingContext } from "./streaming-context.ts";
import { jumpToAnchor } from "./timeline-jump.ts";
import { NestedBlockContext, WideBlock } from "./wide-block.tsx";

/** A paragraph; one that holds only an artifact image yields to the block the image shows. */
function ProseParagraph({ children, ...props }: ComponentProps<"p">) {
  const parts = Children.toArray(children);
  const only = parts.length === 1 ? parts[0] : undefined;
  if (isValidElement<{ src?: unknown }>(only) && typeof only.props.src === "string") {
    if (parseArtifactHref(only.props.src)) return <>{children}</>;
  }
  return (
    <p {...props} {...stylex.props(styles.p)}>
      {children}
    </p>
  );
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
  "data-patch"?: string;
  "data-raw-code"?: string;
}

function FencedCodeBlock(props: FencedPreProps) {
  const patchJson = props["data-patch"];
  const patch = useMemo(() => parseList<HighlightedDiffResponse>(patchJson), [patchJson]);
  if (patch) {
    return (
      <WideBlock>
        <div {...stylex.props(styles.patch)}>
          {patch.map((diff, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a patch may change one path twice
            <DiffCard key={`${diff.path}:${index}`} path={diff.path} diff={diff} />
          ))}
        </div>
      </WideBlock>
    );
  }
  return <SourceCodeBlock {...props} />;
}

function SourceCodeBlock({
  "data-language": language,
  "data-source-lines": sourceLinesJson,
  "data-patch": _patch,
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
                label={copyLabel(copied, "Copy code")}
                disabled={!canCopy}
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

/** What each element and component of a compiled tree renders as. */
const markdownComponents = {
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
  Icon: ProseIcon,
  SessionStatus: ProseSessionStatus,
  Diagram: DiagramSlot,
  Excerpt: BreakoutExcerpt,
  FileTree: BreakoutFileTree,
  Columns: BreakoutColumns,
  Panel,
} satisfies Record<MarkdownComponentName, unknown> & Record<string, unknown>;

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

/** Narration and notice details: the reply components, with compact text, headings, and code. */
const compactMarkdownComponents = {
  ...markdownComponents,
  h1: (props: ComponentProps<"h1">) => <p {...props} {...stylex.props(styles.compactHeading)} />,
  h2: (props: ComponentProps<"h2">) => <p {...props} {...stylex.props(styles.compactHeading)} />,
  h3: (props: ComponentProps<"h3">) => <p {...props} {...stylex.props(styles.compactHeading)} />,
  h4: (props: ComponentProps<"h4">) => <p {...props} {...stylex.props(styles.compactHeading)} />,
  h5: (props: ComponentProps<"h5">) => <p {...props} {...stylex.props(styles.compactHeading)} />,
  h6: (props: ComponentProps<"h6">) => <p {...props} {...stylex.props(styles.compactHeading)} />,
  p: (props: ComponentProps<"p">) => <p {...props} {...stylex.props(styles.compactP)} />,
  ul: (props: ComponentProps<"ul">) => <ul {...props} {...stylex.props(styles.compactList)} />,
  ol: (props: ComponentProps<"ol">) => <ol {...props} {...stylex.props(styles.compactList)} />,
  blockquote: Blockquote,
  // A compiled fence carries highlighted lines as data attributes; narration shows plain code.
  pre: ({ children }: ComponentProps<"pre">) => <pre {...stylex.props(styles.pre)}>{children}</pre>,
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

/** Text not compiled yet, or a block that failed, as it was written. */
function PlainText({ text }: { text: string }) {
  return <p {...stylex.props(styles.p, styles.plainText)}>{text}</p>;
}

class BlockErrorBoundary extends Component<
  { fallback: string; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  render(): ReactNode {
    return this.state.hasError ? <PlainText text={this.props.fallback} /> : this.props.children;
  }
}

/** A compiled block's tree as React elements. It throws on a tree it cannot handle. */
function BlockTree({ tree, compact }: { tree: CompiledBlock["tree"]; compact: boolean }) {
  return useMemo(
    () =>
      toJsxRuntime(tree as Parameters<typeof toJsxRuntime>[0], {
        Fragment,
        jsx,
        jsxs,
        components: (compact
          ? compactMarkdownComponents
          : markdownComponents) as Partial<Components>,
        // A component's `style` attribute that is not CSS is left out, not a failed block.
        ignoreInvalidStyle: true,
      }),
    [tree, compact],
  );
}

/** A diagram step's text, compact so it sits under the drawing without block spacing. */
const stepText = (tree: MarkdownNode, text: string) => (
  <BlockErrorBoundary key={text} fallback={text}>
    <BlockTree tree={tree} compact />
  </BlockErrorBoundary>
);

/**
 * A compiled block, rendered from its tree. No evaluator is given, so nothing in the tree can run
 * as code. A block that fails to build or render shows its source as plain text; the boundary is
 * keyed by the block, so the next version of a streaming block tries again.
 */
const CompiledMarkdownBlock = memo(function CompiledMarkdownBlock({
  block,
  compact = false,
}: {
  block: CompiledBlock;
  compact?: boolean;
}) {
  return (
    <BlockErrorBoundary key={block.key} fallback={block.source}>
      <BlockTree tree={block.tree} compact={compact} />
    </BlockErrorBoundary>
  );
});

/**
 * A message's compiled blocks, or its text as written until the server has compiled it, a moment
 * after the first words arrive.
 */
function MessageBlocks({
  text,
  blocks,
  compact = false,
}: {
  text: string;
  blocks?: CompiledBlock[];
  compact?: boolean;
}) {
  if (!blocks?.length) return text.trim() ? <PlainText text={text} /> : null;
  return blocks.map((block) => (
    <CompiledMarkdownBlock key={block.key} block={block} compact={compact} />
  ));
}

/** Compact Markdown for step narration in the turn rail and notice details (no breakout grid). */
export const CompactMarkdown = memo(function CompactMarkdown({
  text,
  blocks,
}: {
  text: string;
  blocks?: CompiledBlock[];
}) {
  return (
    <StepTextContext value={stepText}>
      <div {...stylex.props(styles.compact)}>
        <MessageBlocks text={text} blocks={blocks} compact />
      </div>
    </StepTextContext>
  );
});

/**
 * Compiled Markdown on the prose grid: a message, or a `.md`, `.mdx`, or table file. A message
 * shows its `text` as written until the server has compiled it, and while it is `isStreaming`,
 * components can wait for what the agent has not submitted yet.
 */
export const Markdown = memo(function Markdown({
  blocks,
  text = "",
  isStreaming = false,
}: {
  blocks?: CompiledBlock[];
  text?: string;
  isStreaming?: boolean;
}) {
  return (
    <StreamingContext value={isStreaming}>
      <StepTextContext value={stepText}>
        <div {...styled("prose", styles.prose)}>
          <MessageBlocks text={text} blocks={blocks} />
        </div>
      </StepTextContext>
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
  patch: {
    display: "flex",
    flexDirection: "column",
    gap: space.md,
  },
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
  prose: {
    display: "grid",
    gridTemplateColumns: `[text-start] min(100%, ${sizes.textWidth}) [text-end] minmax(0, 1fr) [wide-end]`,
    color: theme.textBody,
    fontSize: fontSize.reading,
    lineHeight: lineHeight.relaxed,
    overflowWrap: "break-word",
    minWidth: 0,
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
  plainText: {
    whiteSpace: "pre-wrap",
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
});
