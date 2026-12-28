/** Resizable right-side split pane (full-width on small screens) wrapping `<FileView />`. */

import * as stylex from "@stylexjs/stylex";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { FileViewResponse } from "../../../protocol/rest-api.ts";
import type { PromptReference } from "../../../protocol/ws-ui.ts";
import {
  type FileMark,
  type FileTarget,
  fileKey,
  resolveLinkFromFile,
  sameCodeRange,
  targetRange,
} from "../../../shared/file-links.ts";
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { Button } from "../../base/controls/button.tsx";
import { ErrorBox } from "../../base/controls/error-box.tsx";
import { looks } from "../../base/controls/looks.ts";
import { Segmented } from "../../base/controls/segmented.tsx";
import { canCopy, copyLabel, useCopy } from "../../base/controls/use-copy.ts";
import { formatBytes, wrapLabel } from "../../base/format.ts";
import { styled } from "../../base/style/styled.ts";
import {
  fontSize,
  fontWeight,
  layer,
  radius,
  sizes,
  space,
  theme,
  when,
} from "../../base/style/theme.stylex.ts";
import { DocumentContext } from "../../data/files/document-context.ts";
import {
  FileViewerContext,
  type FileViewerContextValue,
  type OpenFileOptions,
} from "../../data/files/file-viewer-context.tsx";
import { activeWalkthrough } from "../../data/files/file-walkthrough.ts";
import { hoveredCodeLink } from "../../data/files/hovered-code-link.ts";
import { PromptReferenceContext } from "../../data/prompt-references.ts";
import {
  browserPreferences,
  createStoredValue,
  useStoredValue,
} from "../../data/state/stored-value.ts";
import { useWrap } from "../../data/state/wrap-preference.ts";
import { DiffBadge } from "../../ui/components/diff-badge.tsx";
import { QuotePill } from "../../ui/components/quote-pill.tsx";
import { RevisionBadge } from "../../ui/components/revision-badge.tsx";
import { revealAnchor, revealText } from "../../ui/prose/timeline-jump.ts";
import { FileView } from "./file-view.tsx";
import { useDocumentQuote } from "./use-document-quote.ts";
import { useFileViewLoad } from "./use-file-view-load.ts";
import { useLineQuote } from "./use-line-quote.ts";

const VIEW_MODES = [
  { value: "preview", name: "Preview" },
  { value: "source", name: "Source" },
];

export interface FileDrawerProps {
  sessionId: string;
  target: FileTarget;
  onOpenFile: (target: FileTarget, options?: OpenFileOptions) => void;
  /** Go back to the previously opened place; unset when there is none. */
  onBack?: () => void;
  /** Go forward to the place left by going back; unset when there is none. */
  onForward?: () => void;
  onClose: () => void;
  /** Attach quoted lines to the composer; unset when the session takes no new prompts. */
  onQuote?: (ref: PromptReference) => void;
}

const MIN_WIDTH = 340;
/** The width the reader dragged the drawer to, kept in this browser; null for the default. */
const drawerWidth = createStoredValue<number | null>(
  browserPreferences,
  "botdepot:file-drawer-width",
  (raw) => (typeof raw === "number" && raw >= MIN_WIDTH ? raw : null),
  (value) => value === null,
);

export const FileDrawer = memo(function FileDrawer({
  sessionId,
  target,
  onOpenFile,
  onBack,
  onForward,
  onClose,
  onQuote,
}: FileDrawerProps) {
  const file = fileKey(target);
  const { view, viewIsCurrent, loading, error, reload } = useFileViewLoad(sessionId, target);
  const [mode, setMode] = useState<"preview" | "source">(
    target.startLine !== undefined ? "source" : "preview",
  );
  const [copied, copy] = useCopy();
  const [expanded, setExpanded] = useState(false);
  const storedWidth = useStoredValue(drawerWidth);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const width = dragWidth ?? storedWidth;
  const draggingRef = useRef(false);
  const paneRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // A new place picks the mode; a reload of the same place keeps it.
  const place = `${file}#${target.startLine ?? ""}`;
  const [shownPlace, setShownPlace] = useState(place);
  if (shownPlace !== place) {
    setShownPlace(place);
    setMode(target.startLine !== undefined ? "source" : "preview");
  }
  // A heading, figure, or quoted text shows only in the preview.
  const [shownTarget, setShownTarget] = useState(target);
  if (shownTarget !== target) {
    setShownTarget(target);
    if (target.anchor || target.find) setMode("preview");
  }

  const sourceLines =
    view?.kind === "code" ||
    ((view?.kind === "markdown" || view?.kind === "html" || view?.kind === "patch") &&
      mode === "source")
      ? view.lines
      : undefined;
  const [wrap, toggleWrap] = useWrap(view ? sourceLanguage(view) : undefined);
  const quote = useLineQuote({
    onQuote,
    view,
    sourceLines,
    target,
    place,
    bodyRef,
    layoutKey: `${wrap} ${width} ${expanded}`,
  });

  const isDocument = viewIsCurrent && view?.kind === "markdown" && mode === "preview";
  const documentQuote = useDocumentQuote({
    document: isDocument
      ? {
          path: view.path,
          totalLines: view.totalLines,
          ...(target.rev ? { rev: target.rev } : {}),
          ...(target.sessionId ? { sessionId: target.sessionId } : {}),
        }
      : null,
    onQuote,
    bodyRef,
  });

  // Go to the target's heading, figure, or text once per opening; a reload keeps the reader's place.
  const revealedRef = useRef<FileTarget>(undefined);
  const [notFound, setNotFound] = useState<{ target: FileTarget; message: string }>();
  useEffect(() => {
    const body = bodyRef.current;
    if (!isDocument || !body || revealedRef.current === target) return;
    revealedRef.current = target;
    if (target.anchor && !revealAnchor(body, target.anchor)) {
      setNotFound({ target, message: "This section or figure is no longer in the document." });
    } else if (target.find && !revealText(body, target.find.text, target.find.line)) {
      setNotFound({ target, message: "The quoted text has changed. It was here." });
    }
  }, [isDocument, target]);

  const hovered = useSyncExternalStore(hoveredCodeLink.subscribe, hoveredCodeLink.get);
  const walkthrough = useSyncExternalStore(activeWalkthrough.subscribe, activeWalkthrough.get);
  const stepPlace = walkthrough?.stops[walkthrough.stop];
  const stepFocus = !!stepPlace && fileKey(stepPlace.target) === file;
  // Until a newly opened file loads, the old one shows no place.
  const shownRange = useMemo(
    () => (viewIsCurrent ? targetRange(target) : null),
    [viewIsCurrent, target],
  );
  // While the viewer shows the walkthrough's current stop, the other marks fade.
  const showsStep = Boolean(
    stepFocus && stepPlace && shownRange && sameCodeRange(stepPlace.range, shownRange),
  );
  const hoverRange = hovered && fileKey(hovered) === file ? hovered : null;
  // Marks are walkthrough stops, so during a walkthrough a mark goes to its stop.
  const openMark = useCallback(
    (mark: FileMark) =>
      walkthrough && stepFocus
        ? walkthrough.go(
            walkthrough.stops.findIndex(
              (stop) => fileKey(stop.target) === file && sameCodeRange(stop.range, mark),
            ),
          )
        : onOpenFile({
            ...target,
            startLine: mark.startLine,
            endLine: mark.endLine,
            startColumn: mark.startColumn,
            endColumn: mark.endColumn,
          }),
    [onOpenFile, target, walkthrough, stepFocus, file],
  );

  // Escape clears a line selection first, then restores split view when expanded, then closes
  // the drawer.
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.key !== "Escape") return;
      ev.preventDefault();
      if (quote.selection) quote.clear();
      else if (expanded) setExpanded(false);
      else onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [expanded, onClose, quote.selection, quote.clear]);

  const startResize = useCallback((ev: React.PointerEvent) => {
    ev.preventDefault();
    draggingRef.current = true;
    let last: number | null = null;
    const onMove = (moveEv: PointerEvent) => {
      if (!draggingRef.current) return;
      const maxWidth = Math.max(MIN_WIDTH, Math.floor(window.innerWidth * 0.72));
      const next = Math.min(maxWidth, Math.max(MIN_WIDTH, window.innerWidth - moveEv.clientX));
      last = next;
      setDragWidth(next);
    };
    const onUp = () => {
      draggingRef.current = false;
      if (last !== null) drawerWidth.set(last);
      setDragWidth(null);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }, []);

  const openFromView = useCallback(
    (next: FileTarget, options?: OpenFileOptions) =>
      onOpenFile(
        {
          ...(view ? resolveLinkFromFile(next, view.path, target.rev) : next),
          ...(target.sessionId && !next.sessionId ? { sessionId: target.sessionId } : {}),
        },
        options,
      ),
    [onOpenFile, view, target.sessionId, target.rev],
  );
  // Links in a Markdown preview open in this drawer instead of navigating the browser to the path.
  const viewerContext = useMemo<FileViewerContextValue>(
    () => ({
      sessionId,
      openFile: openFromView,
    }),
    [sessionId, openFromView],
  );

  // Until a newly opened page loads, the old one shows, whose answers are not this artifact's.
  const artifactId = viewIsCurrent ? target.artifactId : undefined;
  const attachAnswer = useCallback(
    (text: string) => {
      if (!artifactId) return;
      const owner = target.sessionId ? { fromSessionId: target.sessionId } : {};
      onQuote?.({ kind: "answer", artifactId, text, ...owner });
      // Uncover the prompt, so the reader sees what was added to it. On a small screen the drawer
      // always covers it.
      if (expanded) setExpanded(false);
      else if (paneRef.current && getComputedStyle(paneRef.current).position === "fixed") onClose();
    },
    [onQuote, artifactId, target.sessionId, expanded, onClose],
  );

  const displayPath = view?.displayPath ?? target.path;
  const lineRange =
    target.startLine !== undefined
      ? target.endLine && target.endLine !== target.startLine
        ? `L${target.startLine}–${target.endLine}`
        : `L${target.startLine}`
      : undefined;

  function copyPath() {
    const full = view?.path ?? target.path;
    copy(full);
  }

  return (
    <aside
      ref={paneRef}
      aria-label={`File viewer: ${displayPath}`}
      data-ui-spot="file-viewer"
      data-expanded={expanded ? "true" : undefined}
      onMouseUp={(ev) => {
        // The mouse's own back and forward buttons move through the viewer's history.
        const move = ev.button === 3 ? onBack : ev.button === 4 ? onForward : undefined;
        if (!move) return;
        ev.preventDefault();
        move();
      }}
      style={expanded || width === null ? undefined : { width }}
      {...styled("file-drawer", styles.pane, expanded && styles.paneExpanded)}
    >
      {!expanded && (
        <hr
          aria-orientation="vertical"
          aria-label="Resize file viewer"
          onPointerDown={startResize}
          {...stylex.props(styles.resizeHandle)}
        />
      )}

      <header {...stylex.props(styles.header)}>
        <div {...stylex.props(styles.titleWrap)}>
          <Button
            variant="icon"
            size="small"
            onClick={onBack}
            disabled={!onBack}
            title="Back"
            aria-label="Back"
          >
            <AppIcon name="back" size={14} />
          </Button>
          <Button
            variant="icon"
            size="small"
            onClick={onForward}
            disabled={!onForward}
            title="Forward"
            aria-label="Forward"
          >
            <AppIcon name="forward" size={14} />
          </Button>
          <AppIcon name={view?.kind === "directory" ? "folder" : "file"} size={14} />
          <span title={view?.path ?? target.path} {...stylex.props(looks.truncate, styles.title)}>
            {displayPath}
          </span>
          {viewIsCurrent && view?.revision && <RevisionBadge revision={view.revision} />}
          {viewIsCurrent && view?.diff && <DiffBadge diff={view.diff} />}
          {lineRange && <span {...stylex.props(styles.badge)}>{lineRange}</span>}
          {view?.kind === "code" && view.language !== "text" && (
            <span {...stylex.props(styles.badge)}>{view.language}</span>
          )}
          {view && "size" in view && (
            <span {...stylex.props(styles.badge)}>{formatBytes(view.size)}</span>
          )}
        </div>

        <div {...stylex.props(styles.actions)}>
          {sourceLines && (
            <Button
              variant="icon"
              size="small"
              onClick={toggleWrap}
              title={wrapLabel(wrap)}
              aria-label={wrapLabel(wrap)}
              aria-pressed={wrap}
            >
              <span {...stylex.props(styles.toggleIcon, wrap && styles.toggleIconOn)}>
                <AppIcon name="wrap" size={14} />
              </span>
            </Button>
          )}

          {(view?.kind === "markdown" || view?.kind === "html" || view?.kind === "patch") && (
            <Segmented
              label="View as"
              value={mode}
              choices={VIEW_MODES}
              onPick={(value) => setMode(value === "source" ? "source" : "preview")}
            />
          )}

          <Button
            variant="icon"
            size="small"
            onClick={copyPath}
            title={copyLabel(copied, "Copy full path")}
            aria-label={copyLabel(copied, "Copy full path")}
            disabled={!canCopy}
          >
            <AppIcon name={copied ? "check" : "copy"} size={14} />
          </Button>

          <Button
            variant="icon"
            size="small"
            onClick={reload}
            title="Reload file"
            aria-label="Reload file"
          >
            <AppIcon name="refresh" size={14} />
          </Button>

          <span {...stylex.props(styles.expandToggle)}>
            <Button
              variant="icon"
              size="small"
              onClick={() => setExpanded((prev) => !prev)}
              title={expanded ? "Restore split view (Esc)" : "Expand file viewer"}
              aria-label={expanded ? "Restore split view" : "Expand file viewer"}
            >
              <AppIcon name={expanded ? "minimize" : "maximize"} size={14} />
            </Button>
          </span>

          <Button
            variant="icon"
            size="small"
            onClick={onClose}
            title="Close file viewer (Esc)"
            aria-label="Close file viewer"
          >
            <AppIcon name="close" size={14} />
          </Button>
        </div>
      </header>

      {notFound?.target === target && (
        <div role="status" {...stylex.props(styles.notFound)}>
          <AppIcon name="warning" size={14} />
          {notFound.message}
        </div>
      )}

      <div
        ref={bodyRef}
        onPointerUp={quote.snapTextSelection}
        {...styled("file-drawer-body", styles.body)}
      >
        {loading && !view && <div {...stylex.props(styles.status)}>Loading…</div>}
        {error && (
          <ErrorBox role="alert" style={styles.error}>
            {error}
          </ErrorBox>
        )}
        {view && (
          <FileViewerContext value={viewerContext}>
            <DocumentContext value={documentQuote.documentContext}>
              <PromptReferenceContext value={documentQuote.referenceContext}>
                <FileView
                  view={view}
                  place={shownRange}
                  mode={mode}
                  onOpenFile={openFromView}
                  onAnswer={artifactId && onQuote ? attachAnswer : undefined}
                  selection={quote.selection}
                  onSelectLines={quote.canQuote ? quote.select : undefined}
                  revealKey={target}
                  // An empty list keeps the mark column, so the code does not shift while the file loads.
                  marks={viewIsCurrent || !target.marks ? target.marks : []}
                  hoverRange={viewIsCurrent ? hoverRange : null}
                  onOpenMark={openMark}
                  fadeInactive={showsStep}
                  wrap={wrap}
                />
              </PromptReferenceContext>
            </DocumentContext>
          </FileViewerContext>
        )}
        {quote.pill && (
          <QuotePill
            top={quote.pill.top}
            left={quote.pill.left}
            title={quote.pill.title}
            onQuote={quote.quoteSelection}
          />
        )}
        {documentQuote.pendingQuote && (
          <QuotePill
            fixed
            top={documentQuote.pendingQuote.top}
            left={documentQuote.pendingQuote.left}
            title="Quote into the prompt (Q)"
            onQuote={documentQuote.attachPendingQuote}
          />
        )}
      </div>
    </aside>
  );
});

const styles = stylex.create({
  notFound: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    paddingBlock: space.xs,
    paddingInline: space.md,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: theme.border,
    color: theme.warning,
    fontSize: fontSize.sm,
  },
  pane: {
    position: { default: "relative", [when.smallScreen]: "fixed" },
    zIndex: { default: layer.raised, [when.smallScreen]: layer.chat },
    insetBlock: { default: null, [when.smallScreen]: 0 },
    right: { default: null, [when.smallScreen]: 0 },
    display: { default: "flex", [when.print]: "none" },
    flexDirection: "column",
    flexShrink: 0,
    height: "100dvh",
    width: sizes.fileViewerWidth,
    minWidth: { default: MIN_WIDTH, [when.smallScreen]: "100vw" },
    maxWidth: { default: "75vw", [when.smallScreen]: "100vw" },
    minHeight: 0,
    backgroundColor: theme.canvas,
    borderInlineStartWidth: 1,
    borderInlineStartStyle: "solid",
    borderInlineStartColor: theme.border,
    boxShadow: { default: "none", [when.smallScreen]: theme.shadowOverlay },
  },
  paneExpanded: {
    position: "fixed",
    zIndex: layer.drawer,
    inset: 0,
    width: "100vw",
    minWidth: "100vw",
    maxWidth: "100vw",
    borderInlineStartWidth: 0,
    boxShadow: "none",
  },
  expandToggle: {
    display: { default: "inline-flex", [when.smallScreen]: "none" },
  },
  resizeHandle: {
    position: "absolute",
    insetBlock: 0,
    left: -3,
    width: 6,
    height: "100%",
    margin: 0,
    borderWidth: 0,
    cursor: "col-resize",
    zIndex: layer.raised,
    backgroundColor: { default: "transparent", ":hover": theme.accentBorder },
    display: { default: "block", [when.smallScreen]: "none" },
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    minHeight: `calc(${sizes.control} + ${space.sm})`,
    paddingBlock: space.xs,
    paddingInline: space.md,
    backgroundColor: theme.surface,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: theme.border,
    flexShrink: 0,
  },
  titleWrap: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    minWidth: 0,
    color: theme.textMuted,
  },
  title: {
    color: theme.text,
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
  },
  badge: {
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    fontVariantNumeric: "tabular-nums",
    color: theme.textMuted,
    backgroundColor: theme.surfaceRaised,
    paddingBlock: space.xxs,
    paddingInline: space.xs,
    borderRadius: radius.sm,
    flexShrink: 0,
  },
  actions: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    flexShrink: 0,
  },
  body: {
    position: "relative",
    flex: 1,
    minHeight: 0,
    overflowX: "auto",
    overflowY: "auto",
    overscrollBehavior: "contain",
    scrollbarWidth: "thin",
    display: "flex",
    flexDirection: "column",
  },
  toggleIcon: {
    display: "inline-flex",
  },
  // A pressed toggle keeps the text color, as a pressed IconAction does.
  toggleIconOn: {
    color: theme.text,
  },
  status: {
    padding: space.lg,
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
  error: {
    margin: space.md,
    width: "auto",
  },
});

/** The language whose wrap preference a source view follows: a code file's own, else its kind's. */
function sourceLanguage(view: FileViewResponse): string | undefined {
  switch (view.kind) {
    case "code":
      return view.language;
    case "markdown":
      return "markdown";
    case "html":
      return "html";
    case "patch":
      return "diff";
    default:
      return undefined;
  }
}
