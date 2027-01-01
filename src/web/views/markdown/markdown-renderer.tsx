/** Compiled Markdown in the browser: prose elements, code blocks, links, and the block tree of a message or file. */

import * as stylex from "@stylexjs/stylex";
import { type Components, toJsxRuntime } from "hast-util-to-jsx-runtime";
import {
  Children,
  Component,
  type ComponentProps,
  createContext,
  createElement,
  isValidElement,
  memo,
  type ReactNode,
  useContext,
  useMemo,
} from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import type { MarkdownComponentName } from "../../../document/markdown-components.ts";
import type { HighlightedDiff, HighlightedLine } from "../../../protocol/rest-api.ts";
import type { CompiledBlock, MarkdownNode } from "../../../protocol/ws-ui.ts";
import { parseFileLinkHref, targetRange } from "../../../shared/file-links.ts";
import { parseUiSpotHref } from "../../../shared/ui-spots.ts";
import { StaticPageContext } from "../../base/static-page.tsx";
import { looks } from "../../base/style/looks.ts";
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
import { hoveredCodeLink } from "../../data/files/hovered-code-link.ts";
import { useArtifact } from "../../data/state/artifact-store.ts";
import { useWrap } from "../../data/state/wrap-preference.ts";
import { AppIcon } from "../../ui/app-icon.tsx";
import { Badge } from "../../ui/badge.tsx";
import { CodeActions, codeCard } from "../code/code-card.tsx";
import { DiffCard } from "../code/diff-view.tsx";
import { Excerpt } from "../code/excerpt.tsx";
import { SourceView } from "../code/source-view.tsx";
import { DiagramSlot, openInPanel, ProseImage } from "./artifact-embeds.tsx";
import { artifactDataUrl, parseArtifactHref } from "./artifact-links.ts";
import { Blockquote } from "./blockquote.tsx";
import { Columns, Panel } from "./columns.tsx";
import { FileTree } from "./file-tree.tsx";
import type { Breakout as FlowBreakout } from "./flow.tsx";
import { ProseH1, ProseH2, ProseH3, ProseH4, ProseH5, ProseH6 } from "./heading.tsx";
import { StepTextContext } from "./step-text-context.ts";
import { StreamingContext } from "./streaming-context.ts";
import { jumpToAnchor } from "./timeline-jump.ts";
import { useUiSpotlight } from "./ui-spotlight.tsx";
import { WalkthroughLinkContext, WalkthroughList, walkthroughSteps } from "./walkthrough-list.tsx";
import { NestedBlockContext, WideBlock } from "./wide-block.tsx";

/** The address of the image that is all a paragraph holds. */
function onlyImage(children: ReactNode): string | undefined {
  const parts = Children.toArray(children);
  const only = parts.length === 1 ? parts[0] : undefined;
  if (!isValidElement<{ src?: unknown }>(only) || only.type !== ProseImage) return undefined;
  return typeof only.props.src === "string" ? only.props.src : undefined;
}

/**
 * A paragraph. One that holds only an image may use the wide track, and yields to the block that
 * an artifact image shows.
 */
function ProseParagraph({ children, ...props }: ComponentProps<"p">) {
  const image = onlyImage(children);
  if (parseArtifactHref(image)) return <>{children}</>;
  return (
    <p {...props} {...stylex.props(styles.p, image !== undefined && styles.imageParagraph)}>
      {children}
    </p>
  );
}
ProseParagraph.breakout = ({ children }: { children?: ReactNode }) =>
  onlyImage(children) !== undefined;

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
  const isStatic = useContext(StaticPageContext);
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
          if (viewer?.openAnchor) viewer.openAnchor(trimmedHref.slice(1));
          else jumpToAnchor(ev.currentTarget, trimmedHref);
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
    <a
      {...rest}
      href={href}
      // In an exported document the other links lead to its own pages.
      {...((!isStatic || /^https?:/i.test(href ?? "")) && { target: "_blank", rel: "noreferrer" })}
      {...stylex.props(styles.a)}
    >
      {children}
    </a>
  );
}

/** The source lines of a block in a file, which the wide block around it carries. */
interface SourceLinesProps {
  "data-lines"?: string;
}

interface FencedPreProps extends ComponentProps<"pre">, SourceLinesProps {
  "data-language"?: string;
  "data-source-lines"?: string;
  "data-patch"?: string;
  "data-raw-code"?: string;
}

function FencedCodeBlock(props: FencedPreProps) {
  const patchJson = props["data-patch"];
  const patch = useMemo(() => parseList<HighlightedDiff>(patchJson), [patchJson]);
  if (patch) {
    return (
      <WideBlock lines={props["data-lines"]}>
        <div {...stylex.props(styles.patch)}>
          {patch.map((diff, index) => (
            <DiffCard
              // biome-ignore lint/suspicious/noArrayIndexKey: a patch may change one path twice
              key={`${diff.path}:${index}`}
              path={diff.path}
              diff={diff}
              // The text holds every file of the block, so only the first card copies it.
              copyText={index === 0 ? props["data-raw-code"] : undefined}
            />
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
  "data-lines": sourceLines,
  children,
  ...rest
}: FencedPreProps) {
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
      <WideBlock lines={sourceLines}>
        <pre {...rest} {...stylex.props(styles.pre)}>
          {children}
        </pre>
      </WideBlock>
    );
  }

  return (
    <WideBlock lines={sourceLines}>
      <div data-code-card="" {...styled("code-block", codeCard.frame, styles.codeCard)}>
        <div {...stylex.props(codeCard.header)}>
          <span {...stylex.props(codeCard.lang)}>
            {language && language !== "text" ? language : "text"}
          </span>
          <div {...stylex.props(codeCard.actions)}>
            <CodeActions
              wrap={wrap}
              onToggleWrap={toggleWrap}
              text={rawCode}
              label="Copy code"
              linesShowText
            />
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

function BreakoutExcerpt(props: ComponentProps<typeof Excerpt> & SourceLinesProps) {
  return (
    <WideBlock lines={props["data-lines"]}>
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
function BreakoutFileTree({
  entries,
  "data-lines": sourceLines,
}: { entries?: string } & SourceLinesProps) {
  return (
    <WideBlock lines={sourceLines}>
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
    <div {...stylex.props(styles.textBlock, props["data-alert"] && styles.alert)}>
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

/** What each element and component of a compiled tree renders as. */
const markdownComponents = {
  h1: ProseH1,
  h2: ProseH2,
  h3: ProseH3,
  h4: ProseH4,
  h5: ProseH5,
  h6: ProseH6,
  hr: (props: ComponentProps<"hr">) => <hr {...props} {...stylex.props(styles.hr)} />,
  p: ProseParagraph,
  a: ProseLink,
  img: ProseImage,
  ul: (props: ComponentProps<"ul">) => <BulletList {...props} />,
  ol: ProseOrderedList,
  input: TaskMark,
  blockquote: ProseBlockquote,
  code: (props: ComponentProps<"code">) => <code {...props} {...stylex.props(styles.code)} />,
  pre: FencedCodeBlock,
  table: ProseTable,
  math: ProseMath,
  th: (props: ComponentProps<"th">) => <th {...props} {...stylex.props(styles.th)} />,
  td: (props: ComponentProps<"td">) => <td {...props} {...stylex.props(styles.td)} />,
  Icon: ProseIcon,
  Badge,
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
  ul: (props: ComponentProps<"ul">) => <BulletList {...props} compact />,
  ol: (props: ComponentProps<"ol">) => <ol {...props} {...stylex.props(styles.compactList)} />,
  blockquote: Blockquote,
  // A compiled fence carries highlighted lines as data attributes; narration shows plain code.
  pre: ({ children }: ComponentProps<"pre">) => <pre {...stylex.props(styles.pre)}>{children}</pre>,
};

/** Whether the closest list is a bulleted task list, whose marks stand where its bullets would. */
const TaskBulletsContext = createContext(false);

/** Whether a task list item is checked. Its mark comes first, in a paragraph when the list is loose. */
function isTaskDone(children: ReactNode): boolean {
  return Children.toArray(children).some(
    (child) =>
      isValidElement<{ checked?: boolean; children?: ReactNode }>(child) &&
      ((child.type === TaskMark && child.props.checked === true) ||
        (child.type === markdownComponents.p && isTaskDone(child.props.children)) ||
        (child.type === compactMarkdownComponents.p && isTaskDone(child.props.children))),
  );
}

/** A bulleted list; one with tasks (`- [ ]`) shows boxes for bullets and dims the finished ones. */
function BulletList({ compact, children, ...props }: ComponentProps<"ul"> & { compact?: boolean }) {
  const listStyle = compact ? styles.compactList : styles.list;
  if (!props.className?.split(" ").includes("contains-task-list")) {
    return (
      <TaskBulletsContext value={false}>
        <ul {...props} {...stylex.props(listStyle)}>
          {children}
        </ul>
      </TaskBulletsContext>
    );
  }
  return (
    <TaskBulletsContext value={true}>
      <ul
        {...props}
        {...stylex.props(listStyle, styles.taskList, !compact && styles.spacedTaskList)}
      >
        {Children.map(children, (item) =>
          isValidElement<ComponentProps<"li">>(item) && item.type === "li" ? (
            <li
              {...item.props}
              {...stylex.props(
                !item.props.className?.includes("task-list-item") && styles.plainItem,
                isTaskDone(item.props.children) && styles.toneMuted,
              )}
            />
          ) : (
            item
          ),
        )}
      </ul>
    </TaskBulletsContext>
  );
}

/** The state of a task list item. It is not a control: the text it comes from is the agent's. */
function TaskMark({ checked }: ComponentProps<"input">) {
  const inBullets = useContext(TaskBulletsContext);
  return (
    <span
      role="img"
      aria-label={checked ? "Done" : "Open"}
      {...styled(
        "task-mark",
        styles.inlineIcon,
        checked ? styles.toneSuccess : styles.openTask,
        inBullets && styles.taskBullet,
      )}
    >
      <AppIcon name={checked ? "taskDone" : "taskOpen"} size={16} />
    </span>
  );
}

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

/** A numbered list; one where two or more items link to lines in a file becomes a walkthrough once the reply is complete. */
function ProseOrderedList(props: ComponentProps<"ol">) {
  const isStreaming = useContext(StreamingContext);
  // A walkthrough opens files in the viewer, where it would replace the document it is in.
  const inDocument = useDocument() !== null;
  const steps = isStreaming || inDocument ? null : walkthroughSteps(props.children);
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

const styles = stylex.create({
  patch: {
    display: "flex",
    flexDirection: "column",
    gap: space.md,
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
    // Lighter tints than the shared defaults; a tip's tint mixes from its title color and stays. A
    // `createTheme` would also reset every other color to the dark theme.
    [theme.accentSurface]: `color-mix(in srgb, ${theme.accent} 9%, transparent)`,
    [theme.warningSurface]: `color-mix(in srgb, ${theme.warning} 9%, transparent)`,
    [theme.errorSurface]: `color-mix(in srgb, ${theme.error} 9%, transparent)`,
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
  imageParagraph: {
    gridColumn: "text-start / wide-end",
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
  taskList: {
    display: "flex",
    flexDirection: "column",
    listStyleType: "none",
    paddingInlineStart: space.xl,
  },
  /** An item without a box, in a list that has some. */
  plainItem: { listStyleType: "disc" },
  spacedTaskList: { rowGap: space.sm },
  openTask: { color: theme.borderControl },
  /**
   * Hangs the mark in the indent of the list, centered on the first line. It floats, so that the
   * space after it collapses and wrapped text lines up with the first line.
   */
  taskBullet: {
    float: "inline-start",
    width: space.xl,
    height: "1lh",
    marginInlineStart: `calc(-1 * ${space.xl})`,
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
