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
  sameFile,
  targetRange,
} from "../../../shared/file-links.ts";
import { formatBytes, wrapLabel } from "../../base/format.ts";
import { modShortcut } from "../../base/keys.ts";
import { focus } from "../../base/style/focus.ts";
import { looks } from "../../base/style/looks.ts";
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
import { canCopy, copyLabel, useCopy } from "../../base/use-copy.ts";
import { DocumentContext } from "../../data/files/document-context.ts";
import {
  FileViewerContext,
  type FileViewerContextValue,
  type OpenFileOptions,
} from "../../data/files/file-viewer-context.tsx";
import { activeWalkthrough } from "../../data/files/file-walkthrough.ts";
import { hoveredCodeLink } from "../../data/files/hovered-code-link.ts";
import { PromptReferenceContext } from "../../data/prompt-references.ts";
import { useDraftReferences } from "../../data/state/composer-drafts.ts";
import {
  browserPreferences,
  createStoredValue,
  useStoredValue,
} from "../../data/state/stored-value.ts";
import { useWrap } from "../../data/state/wrap-preference.ts";
import { AppIcon } from "../../ui/app-icon.tsx";
import { ErrorBox } from "../../ui/error-box.tsx";
import { IconButton } from "../../ui/icon-button.tsx";
import { Menu, MenuItem } from "../../ui/menu.tsx";
import { DiffBadge } from "../../views/code/diff-badge.tsx";
import { RevisionBadge } from "../../views/code/revision-badge.tsx";
import { revealAnchor, revealText } from "../../views/markdown/timeline-jump.ts";
import { QuotePill } from "../../views/quoting/quote-pill.tsx";
import { FileView } from "./file-view.tsx";
import type { PagePart } from "./html-page.tsx";
import { useDocumentQuote } from "./use-document-quote.ts";
import { useFileViewLoad } from "./use-file-view-load.ts";
import { useLineQuote } from "./use-line-quote.ts";

export interface FileDrawerProps {
  sessionId: string;
  target: FileTarget;
  onOpenFile: (target: FileTarget, options?: OpenFileOptions) => void;
  /** Show the list of files, to pick another one. */
  onOpenFiles: () => void;
  /** Go back to the previously opened place; unset when there is none. */
  onBack?: () => void;
  /** The place that `onBack` goes to. */
  backTo?: FileTarget;
  /** Go forward to the place left by going back; unset when there is none. */
  onForward?: () => void;
  onClose: () => void;
  /** Attach quoted lines to the composer; unset when the session takes no new prompts. */
  onQuote?: (ref: PromptReference) => void;
  /** The session whose prompt `onQuote` adds to; `sessionId` can be a teammate's. */
  promptSessionId: string;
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
  onOpenFiles,
  onBack,
  backTo,
  onForward,
  onClose,
  onQuote,
  promptSessionId,
}: FileDrawerProps) {
  const file = fileKey(target);
  const { view, viewIsCurrent, loading, error, reload } = useFileViewLoad(sessionId, target);
  const [mode, setMode] = useState(() => modeOf(target));
  const [copied, copy] = useCopy();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const storedWidth = useStoredValue(drawerWidth);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const width = dragWidth ?? storedWidth;
  const draggingRef = useRef(false);
  const paneRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const place = `${file}#${target.startLine ?? ""}`;
  // Each opening picks the mode; a reload keeps it.
  const [shownTarget, setShownTarget] = useState(target);
  if (shownTarget !== target) {
    setShownTarget(target);
    setMode(modeOf(target));
  }

  const hasModes =
    view?.kind === "markdown" ||
    view?.kind === "patch" ||
    (view?.kind === "html" && view.lines !== undefined);
  const shownMode = hasModes ? mode : "preview";
  const sourceLines =
    view?.kind === "code" || (hasModes && shownMode === "source") ? view.lines : undefined;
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

  const isDocument = viewIsCurrent && view?.kind === "markdown" && shownMode === "preview";
  const documentQuote = useDocumentQuote({
    document: isDocument
      ? {
          path: view.path,
          totalLines: view.totalLines,
          ...(target.rev ? { rev: target.rev } : {}),
          ...(target.sessionId ? { sessionId: target.sessionId } : {}),
          ...(target.artifactId ? { artifactId: target.artifactId } : {}),
        }
      : null,
    onQuote,
    bodyRef,
  });

  // Go to where the reader left the target, or to its heading, figure, or text, once per opening; a
  // reload keeps the reader's place.
  const revealedRef = useRef<FileTarget>(undefined);
  const [notFound, setNotFound] = useState<{ target: FileTarget; message: string }>();
  useEffect(() => {
    const body = bodyRef.current;
    const before = revealedRef.current;
    if (!viewIsCurrent || !body || before === target) return;
    revealedRef.current = target;
    if (target.left) return holdScroll(body, target.left.scrollTop);
    // A file starts at its top, but a section that is gone keeps the reader's place in the document.
    // The source view has already gone to a line.
    const isJump = target.anchor || target.find;
    const isWithin = isJump && before && sameFile(before, target);
    if (target.startLine === undefined && !isWithin) body.scrollTop = 0;
    if (!isDocument) return;
    if (target.anchor && !revealAnchor(body, target.anchor)) {
      setNotFound({ target, message: "This section or figure is no longer in the document." });
    } else if (target.find && !revealText(body, target.find.text, target.find.line)) {
      setNotFound({ target, message: "The quoted text has changed. It was here." });
    }
  }, [viewIsCurrent, isDocument, target]);

  const linesNotShown =
    viewIsCurrent && view?.kind === "html" && !view.lines && target.startLine !== undefined;
  const notice = linesNotShown
    ? "The linked lines are not shown: the page is too large to view as text (limit 1 MB)."
    : notFound?.target === target
      ? notFound.message
      : undefined;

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
            ...fileOf(target),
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
      openAnchor: (anchor) => onOpenFile({ ...fileOf(target), anchor }),
    }),
    [sessionId, openFromView, onOpenFile, target],
  );

  // Until a newly opened page loads, the old one shows, whose context is not this artifact's.
  const artifactId = viewIsCurrent ? target.artifactId : undefined;
  const references = useDraftReferences(promptSessionId);
  const attached = useMemo(() => {
    const texts: Partial<Record<PagePart, string>> = {};
    for (const ref of references) {
      if (ref.kind !== "page-context" || ref.artifactId !== artifactId) continue;
      if (ref.fromSessionId === target.sessionId) texts[ref.part ?? "context"] = ref.text;
    }
    return texts;
  }, [references, artifactId, target.sessionId]);
  const attachPageText = useCallback(
    (part: PagePart, text: string) => {
      if (!artifactId) return;
      const owner = target.sessionId ? { fromSessionId: target.sessionId } : {};
      const other = part === "context" ? {} : { part };
      onQuote?.({ kind: "page-context", artifactId, text, ...other, ...owner });
      // Uncover the prompt, so the reader sees what was added to it. On a small screen the drawer
      // always covers it.
      if (expanded) setExpanded(false);
      else if (coversPage(paneRef.current)) onClose();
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

  // While another file loads, the bar names the file that still shows.
  const isShown = viewIsCurrent || !view;
  const isSubmitted = isShown && target.artifactId !== undefined;
  const folders = isSubmitted ? [] : foldersOf(view);
  const parent = folders.at(-1);
  /** A menu row's action, which also closes the menu. */
  const act = (run: () => void) => () => {
    run();
    setMenu(null);
  };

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
        <IconButton
          icon="back"
          onClick={onBack}
          disabled={!onBack}
          label="Back"
          title={backTo && `Back to ${placeName(backTo)}`}
        />
        <button
          type="button"
          aria-haspopup="dialog"
          title={[
            isSubmitted ? "Submitted file" : (view?.path ?? target.path),
            view && "size" in view && formatBytes(view.size),
            `Click to change the file (${modShortcut("O")})`,
          ]
            .filter(Boolean)
            .join("\n")}
          onClick={onOpenFiles}
          {...stylex.props(styles.fileButton, focus.ring)}
        >
          <AppIcon name={view?.kind === "directory" ? "folder" : "file"} size={14} />
          <span {...stylex.props(styles.path)}>
            {parent && (
              <span {...stylex.props(styles.dirs)}>
                <span {...stylex.props(looks.truncate)}>
                  {folders.map(({ name }) => (name === "/" ? "" : name)).join("/")}
                </span>
                <span {...stylex.props(styles.slash)}>/</span>
              </span>
            )}
            <span {...stylex.props(looks.truncate, styles.title)}>
              {displayPath === "." ? rootName(view) : displayPath.split("/").at(-1) || displayPath}
            </span>
          </span>
          <AppIcon name="down" size={12} />
        </button>
        {viewIsCurrent && view?.revision && <RevisionBadge revision={view.revision} />}
        {viewIsCurrent && view?.diff && <DiffBadge diff={view.diff} />}
        {isShown && lineRange && <span {...stylex.props(styles.badge)}>{lineRange}</span>}
        <div {...stylex.props(styles.actions)}>
          <IconButton
            icon={copied ? "check" : "copy"}
            onClick={copyPath}
            label={copyLabel(copied, "Copy full path")}
            disabled={!canCopy}
          />
          <IconButton icon="refresh" onClick={reload} label="Reload file" />
          <IconButton
            icon="more"
            label="More actions"
            expanded={menu !== null}
            onClick={(ev) => setMenu(menu ? null : ev.currentTarget)}
          />
          <IconButton
            icon="close"
            onClick={onClose}
            title="Close file viewer (Esc)"
            label="Close file viewer"
          />
          {menu && (
            <Menu anchor={menu} onClose={() => setMenu(null)} label="File actions">
              {hasModes && (
                <MenuItem
                  icon={shownMode === "source" ? "file" : "fileCode"}
                  onSelect={act(() => setMode(shownMode === "source" ? "preview" : "source"))}
                >
                  {shownMode === "source" ? "Show preview" : "Show source"}
                </MenuItem>
              )}
              {sourceLines && (
                <MenuItem icon="wrap" onSelect={act(toggleWrap)}>
                  {wrapLabel(wrap)}
                </MenuItem>
              )}
              <MenuItem
                icon="folder"
                title={parent?.path}
                disabled={!parent}
                onSelect={act(() => parent && openFromView({ path: parent.path, folder: true }))}
              >
                Open containing folder
              </MenuItem>
              {(expanded || !coversPage(paneRef.current)) && (
                <MenuItem
                  icon={expanded ? "minimize" : "maximize"}
                  onSelect={act(() => setExpanded(!expanded))}
                >
                  {expanded ? "Restore split view" : "Expand to full width"}
                </MenuItem>
              )}
            </Menu>
          )}
        </div>
      </header>

      {notice && (
        <div role="status" {...stylex.props(styles.notice)}>
          <AppIcon name="warning" size={14} />
          {notice}
        </div>
      )}

      <div
        ref={bodyRef}
        data-mode={viewIsCurrent ? shownMode : undefined}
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
                  // The browser remembers how high each chunk of lines was, which is wrong for another file.
                  key={view.path}
                  view={view}
                  place={shownRange}
                  mode={shownMode}
                  onOpenFile={openFromView}
                  onAttach={artifactId && onQuote ? attachPageText : undefined}
                  attached={attached}
                  selection={quote.selection}
                  onSelectLines={quote.canQuote ? quote.select : undefined}
                  revealKey={target.left ? undefined : target}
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
  notice: {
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
    // With the top bar, which would cover the half of the resize handle beside it.
    zIndex: { default: layer.header, [when.smallScreen]: layer.chat },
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
    containerName: "viewer",
    containerType: "inline-size",
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    minHeight: `calc(${sizes.control} + ${space.sm})`,
    paddingBlock: space.xs,
    paddingInline: space.md,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: theme.border,
    flexShrink: 0,
  },
  fileButton: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    minWidth: 0,
    height: sizes.controlSmall,
    paddingBlock: 0,
    paddingInline: space.xs,
    borderWidth: 0,
    borderRadius: radius.md,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
    color: theme.textMuted,
    cursor: "pointer",
  },
  path: {
    display: "flex",
    minWidth: 0,
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
  },
  /** Gives way first; the name is cut only when it does not fit alone. */
  dirs: { display: "flex", minWidth: 0, overflow: "hidden" },
  slash: { flexShrink: 0 },
  title: {
    flexShrink: 0,
    maxWidth: "100%",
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
    marginInlineStart: "auto",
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

/** The name of the session's directory: what the full path has before the shown one. */
function rootName(view: FileViewResponse | null): string {
  if (!view) return ".";
  const { path, displayPath } = view;
  const root = displayPath === "." ? path : path.slice(0, -displayPath.length - 1);
  return root.split("/").at(-1) || "/";
}

/** The folders above the shown path, from the session's directory, or from the root when outside it. */
function foldersOf(view: FileViewResponse | null): { name: string; path: string }[] {
  if (!view || view.displayPath === "." || view.displayPath === "/") return [];
  const { path } = view;
  // For a file too large to show at a revision, the shown path is as the link wrote it, such as `../a`.
  const isPart = path.endsWith(`/${view.displayPath}`);
  const displayPath = isPart || view.displayPath.startsWith("~") ? view.displayPath : path;
  const outside = /^[/~]/.test(displayPath);
  const names = displayPath.split("/").slice(0, -1);
  if (!outside) names.unshift(rootName(view));
  const parts = path.split("/");
  return names.map((name, i) => ({
    name: name || "/",
    path: parts.slice(0, i - names.length).join("/") || "/",
  }));
}

/**
 * Scroll `body` to `top`, and again as excerpts and images load and make its content taller, until
 * the reader does something. Returns what ends it sooner.
 */
function holdScroll(body: HTMLElement, top: number): () => void {
  const acts = ["wheel", "touchstart", "pointerdown", "keydown"];
  const observer = new ResizeObserver(() => {
    body.scrollTop = top;
  });
  const end = () => {
    observer.disconnect();
    for (const act of acts) window.removeEventListener(act, end, true);
  };
  body.scrollTop = top;
  for (const child of body.children) observer.observe(child);
  for (const act of acts) window.addEventListener(act, end, true);
  return end;
}

/** The file of `target` with its marks, without the place in it. */
function fileOf({ path, sessionId, artifactId, rev, diff, marks }: FileTarget): FileTarget {
  return { path, sessionId, artifactId, rev, diff, marks };
}

/** How to show a newly opened place: as the reader left it, else its lines in the source. */
function modeOf({ left, startLine, anchor, find }: FileTarget): "preview" | "source" {
  if (left) return left.mode;
  return startLine !== undefined && !anchor && !find ? "source" : "preview";
}

/** A place as the tooltip of Back names it, such as `app.tsx, line 42`. */
function placeName({ path, startLine, anchor }: FileTarget): string {
  if (path === ".") return "the session's folder";
  const name = path.split("/").findLast(Boolean) ?? path;
  if (startLine !== undefined) return `${name}, line ${startLine}`;
  return anchor ? `${name}, #${anchor}` : name;
}

/** Whether the viewer lies over the page, as at full width and always on a small screen. */
function coversPage(pane: HTMLElement | null): boolean {
  return pane !== null && getComputedStyle(pane).position === "fixed";
}
