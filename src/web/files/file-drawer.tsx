/** Resizable right-side split pane (full-width on small screens) wrapping `<FileView />`. */

import * as stylex from "@stylexjs/stylex";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { FileViewResponse } from "../../protocol/rest-api.ts";
import type { PromptReference } from "../../protocol/ws-ui.ts";
import { DiffBadge } from "../components/diff-badge.tsx";
import { FileView, formatBytes } from "../components/file-view.tsx";
import { QuotePill } from "../components/quote-pill.tsx";
import { RevisionBadge } from "../components/revision-badge.tsx";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { ErrorBox } from "../controls/error-box.tsx";
import { looks } from "../controls/looks.ts";
import { Segmented } from "../controls/segmented.tsx";
import { isEditableTarget } from "../editable-target.ts";
import { fileChanges } from "../file-changes.ts";
import { fetchArtifactView, fetchSessionFile } from "../file-fetch.ts";
import {
  type CodeRange,
  type FileMark,
  type FileTarget,
  fileKey,
  resolveLinkFromFile,
  sameCodeRange,
  targetRange,
} from "../file-links.ts";
import {
  FileViewerContext,
  type FileViewerContextValue,
  type OpenFileOptions,
} from "../file-viewer-context.tsx";
import { activeWalkthrough } from "../file-walkthrough.ts";
import { hoveredCodeLink } from "../hovered-code-link.ts";
import { browserPreferences, createStoredValue, useStoredValue } from "../stored-value.ts";
import { styled } from "../style/styled.ts";
import {
  fontSize,
  fontWeight,
  layer,
  radius,
  sizes,
  space,
  theme,
  when,
} from "../style/theme.stylex.ts";
import { useCopy } from "../use-copy.ts";
import { useWrap } from "../wrap-preference.ts";
import { lineQuote, selectedCodeRange } from "./line-quote.ts";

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
const PILL_HEIGHT = 28;
const PILL_GAP = 6;
const PILL_HALF_WIDTH = 48;
/** Pill center when the reader selected without releasing over the body (keyboard or `Q`). */
const PILL_DEFAULT_X = 140;

/** `L12`, `L12–14`, or with columns `L12:5–20` and `L12:5–14:3`. */
function selectionLabel({ startLine, endLine, startColumn, endColumn }: CodeRange): string {
  if (startColumn !== undefined && endColumn !== undefined) {
    return startLine === endLine
      ? `L${startLine}:${startColumn}–${endColumn}`
      : `L${startLine}:${startColumn}–${endLine}:${endColumn}`;
  }
  return startLine === endLine ? `L${startLine}` : `L${startLine}–${endLine}`;
}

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
  const [view, setView] = useState<FileViewResponse | null>(null);
  // The file `view` shows; until a newly opened file loads, the old one stays without marks.
  const [viewFile, setViewFile] = useState<string | null>(null);
  // A revision or diff is part of the file: the same path at another commit is another file.
  const file = fileKey(target);
  const viewIsCurrent = viewFile === file;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [mode, setMode] = useState<"preview" | "source">(
    target.startLine !== undefined ? "source" : "preview",
  );
  const [copied, copy] = useCopy();
  const [expanded, setExpanded] = useState(false);
  const storedWidth = useStoredValue(drawerWidth);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const width = dragWidth ?? storedWidth;
  const draggingRef = useRef(false);
  const [selection, setSelection] = useState<CodeRange | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  /** Where the reader last released the pointer, in px from the left edge of the scrolled content. */
  const [releaseX, setReleaseX] = useState<number | null>(null);
  const [pill, setPill] = useState<{ top: number; left: number } | null>(null);
  // A new place clears the selection and picks the mode; a reload of the same place keeps them.
  const place = `${file}#${target.startLine ?? ""}`;
  const [shownPlace, setShownPlace] = useState(place);
  if (shownPlace !== place) {
    setShownPlace(place);
    setSelection(null);
    setReleaseX(null);
    setMode(target.startLine !== undefined ? "source" : "preview");
  }

  useEffect(() => {
    if (reloadTick < 0) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    const load = target.artifactId
      ? fetchArtifactView(sessionId, target.artifactId, ctrl.signal)
      : fetchSessionFile(
          sessionId,
          target.path,
          target.diff ? { diff: target.diff } : target.rev ? { rev: target.rev } : undefined,
          ctrl.signal,
        );
    load
      .then((res) => {
        if (!ctrl.signal.aborted) {
          setView(res);
          setViewFile(file);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) {
          setError(err instanceof Error ? err.message : String(err));
          setView(null);
          setLoading(false);
        }
      });
    return () => ctrl.abort();
  }, [sessionId, file, target.path, target.artifactId, target.rev, target.diff, reloadTick]);

  const sourceLines =
    view?.kind === "code" ||
    ((view?.kind === "markdown" || view?.kind === "html" || view?.kind === "patch") &&
      mode === "source")
      ? view.lines
      : undefined;
  const canQuote = Boolean(onQuote && sourceLines);
  const [wrap, toggleWrap] = useWrap(view ? sourceLanguage(view) : undefined);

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

  const quoteSelection = useCallback(() => {
    if (!onQuote || !view || !sourceLines || !selection) return;
    const ref = lineQuote(
      view.path,
      sourceLines,
      selection,
      target.sessionId,
      quotedRev(view, target),
    );
    if (!ref) return;
    onQuote(ref);
    window.getSelection()?.removeAllRanges();
    setSelection(null);
  }, [onQuote, view, sourceLines, selection, target]);

  // On release, text selected in the source view becomes the lines or exact characters Quote
  // sends, kept as a tint in place of the browser's selection. A plain click clears it.
  const snapTextSelection = (ev: React.PointerEvent) => {
    if (!canQuote || (ev.target instanceof Element && ev.target.closest(".quote-pill"))) return;
    const body = bodyRef.current;
    if (body) setReleaseX(ev.clientX - body.getBoundingClientRect().left + body.scrollLeft);
    if (ev.target instanceof Element && ev.target.closest("[data-line-gutter]")) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setSelection(null);
      return;
    }
    const range = sel.getRangeAt(0);
    if (!body?.contains(range.commonAncestorContainer)) return;
    const picked = selectedCodeRange(range);
    if (!picked) return;
    sel.removeAllRanges();
    setSelection(picked);
  };

  // Measure where the Quote pill goes: above the first selected line, or below the last one
  // when the selection starts at the top of the file, and within the visible width. Wrapping and
  // the pane's width move the lines, so they measure again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: wrap, width, and expanded change the layout measured here
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!selection || !body) {
      setPill(null);
      return;
    }
    const rowTop = (line: number) => {
      const row = body.querySelector<HTMLElement>(`[data-line="${line}"]`);
      if (!row) return null;
      return row.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
    };
    const firstRow = body.querySelector<HTMLElement>(`[data-line="${selection.startLine}"]`);
    const first = rowTop(selection.startLine);
    if (!firstRow || first === null) {
      setPill(null);
      return;
    }
    // The pill sits in the scrolled content: keep it in the visible part, and within the lines,
    // which are all as wide as the longest, so it never widens what scrolls after a wrap.
    const min = body.scrollLeft + PILL_HALF_WIDTH;
    const max =
      Math.min(body.scrollLeft + body.clientWidth, firstRow.offsetWidth) - PILL_HALF_WIDTH;
    const left = Math.min(Math.max(releaseX ?? PILL_DEFAULT_X, min), max);
    if (first >= PILL_HEIGHT + PILL_GAP) {
      setPill({ top: first - PILL_HEIGHT - PILL_GAP, left });
      return;
    }
    const lastRow = body.querySelector<HTMLElement>(`[data-line="${selection.endLine}"]`);
    const last = rowTop(selection.endLine) ?? first;
    setPill({ top: last + (lastRow?.offsetHeight ?? 0) + PILL_GAP, left });
  }, [selection, releaseX, wrap, width, expanded]);

  // Q quotes the selected lines unless the reader is typing. It listens in the capture phase so
  // the Dock's type-to-focus does not take the key into the prompt first.
  useEffect(() => {
    if (!selection || !canQuote) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== "q" || isEditableTarget(ev.target) || ev.metaKey || ev.ctrlKey || ev.altKey)
        return;
      ev.preventDefault();
      ev.stopPropagation();
      quoteSelection();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [selection, canQuote, quoteSelection]);

  // Escape clears a line selection first, then restores split view when expanded, then closes
  // the drawer.
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.key !== "Escape") return;
      ev.preventDefault();
      if (selection) {
        window.getSelection()?.removeAllRanges();
        setSelection(null);
      } else if (expanded) setExpanded(false);
      else onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [expanded, onClose, selection]);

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

  const viewPath = view?.path;

  // Reload the open file each time the agent may have changed it; a commit never changes, and
  // neither does a diff between two commits.
  const fixed = Boolean(target.rev || target.diff?.includes(".."));
  useEffect(() => {
    if (!viewPath || target.artifactId || fixed) return;
    let seen = fileChanges.version(sessionId, viewPath);
    return fileChanges.subscribe(() => {
      const now = fileChanges.version(sessionId, viewPath);
      if (now === seen) return;
      seen = now;
      setReloadTick((n) => n + 1);
    });
  }, [sessionId, viewPath, target.artifactId, fixed]);
  const openFromView = useCallback(
    (next: FileTarget, options?: OpenFileOptions) =>
      onOpenFile(
        {
          ...(viewPath ? resolveLinkFromFile(next, viewPath, target.rev) : next),
          ...(target.sessionId && !next.sessionId ? { sessionId: target.sessionId } : {}),
        },
        options,
      ),
    [onOpenFile, viewPath, target.sessionId, target.rev],
  );
  // Links in a Markdown preview open in this drawer instead of navigating the browser to the path.
  const viewerContext = useMemo<FileViewerContextValue>(
    () => ({
      sessionId,
      openFile: openFromView,
    }),
    [sessionId, openFromView],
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
              title={wrap ? "Unwrap lines" : "Wrap lines"}
              aria-label={wrap ? "Unwrap lines" : "Wrap lines"}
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
            title="Copy full path"
            aria-label="Copy full path"
          >
            <AppIcon name={copied ? "check" : "copy"} size={14} />
          </Button>

          <Button
            variant="icon"
            size="small"
            onClick={() => setReloadTick((n) => n + 1)}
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

      <div ref={bodyRef} onPointerUp={snapTextSelection} {...stylex.props(styles.body)}>
        {loading && !view && <div {...stylex.props(styles.status)}>Loading…</div>}
        {error && (
          <ErrorBox role="alert" style={styles.error}>
            {error}
          </ErrorBox>
        )}
        {view && (
          <FileViewerContext value={viewerContext}>
            <FileView
              view={view}
              place={shownRange}
              mode={mode}
              onOpenFile={openFromView}
              selection={canQuote ? selection : null}
              onSelectLines={canQuote ? setSelection : undefined}
              revealKey={target}
              // An empty list keeps the mark column, so the code does not shift while the file loads.
              marks={viewIsCurrent || !target.marks ? target.marks : []}
              hoverRange={viewIsCurrent ? hoverRange : null}
              onOpenMark={openMark}
              fadeInactive={showsStep}
              wrap={wrap}
            />
          </FileViewerContext>
        )}
        {canQuote && selection && pill && (
          <QuotePill
            top={pill.top}
            left={pill.left}
            title={`Quote ${selectionLabel(selection)} into the prompt (Q)`}
            onQuote={quoteSelection}
          />
        )}
      </div>
    </aside>
  );
});

const styles = stylex.create({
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

/**
 * The commit quoted lines come from: a diff's newer side (its older side for a deleted file), or
 * the revision the file is shown at; unset for the file on disk.
 */
function quotedRev(view: FileViewResponse, target: FileTarget): string | undefined {
  if (!view.diff) return target.rev;
  return view.diff.status === "deleted" ? view.diff.base.commit : view.diff.head?.commit;
}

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
