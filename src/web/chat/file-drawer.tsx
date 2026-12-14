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
import { hoveredCodeLink } from "../code-links.ts";
import { activeWalkthrough } from "../code-walkthrough.ts";
import { FileView, formatBytes } from "../components/file-view.tsx";
import type { LineRange } from "../components/source-view.tsx";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { fileChanges } from "../file-changes.ts";
import { type FileMark, resolveLinkFromFile, targetRange } from "../file-links.ts";
import {
  type FileTarget,
  FileViewerContext,
  type FileViewerContextValue,
  fetchArtifactView,
  fetchSessionDiff,
  fetchSessionFile,
  type OpenFileOptions,
} from "../file-viewer-context.tsx";
import { lineQuote, selectedLineRange } from "../line-quote.ts";
import { browserPreferences, createStoredValue, useStoredValue } from "../stored-value.ts";
import { focus } from "../style/focus.ts";
import { styled } from "../style/styled.ts";
import {
  fontSize,
  fontWeight,
  layer,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
  when,
} from "../style/theme.stylex.ts";
import { QuotePill } from "./quote-pill.tsx";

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

function selectionLabel({ startLine, endLine }: LineRange): string {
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [mode, setMode] = useState<"preview" | "source">("preview");
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const storedWidth = useStoredValue(drawerWidth);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const width = dragWidth ?? storedWidth;
  const draggingRef = useRef(false);
  const [selection, setSelection] = useState<LineRange | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  /** Where the reader last released the pointer in the body, in px from its left edge. */
  const [releaseX, setReleaseX] = useState<number | null>(null);
  const [pillTop, setPillTop] = useState<number | null>(null);
  /** The place the shown view was loaded for, so a reload of it keeps the selection and mode. */
  const loadedPlaceRef = useRef<string | null>(null);

  useEffect(() => {
    if (reloadTick < 0) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    const load = target.artifactId
      ? fetchArtifactView(sessionId, target.artifactId, ctrl.signal)
      : fetchSessionFile(sessionId, target.path, undefined, ctrl.signal);
    const place = `${target.artifactId ?? target.path}#${target.startLine ?? ""}`;
    load
      .then((res) => {
        if (!ctrl.signal.aborted) {
          setView(res);
          setLoading(false);
          if (loadedPlaceRef.current !== place) {
            loadedPlaceRef.current = place;
            setSelection(null);
            setMode(target.startLine !== undefined ? "source" : "preview");
          }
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
  }, [sessionId, target.path, target.artifactId, target.startLine, reloadTick]);

  const sourceLines =
    view?.kind === "code" ||
    ((view?.kind === "markdown" || view?.kind === "html" || view?.kind === "patch") &&
      mode === "source")
      ? view.lines
      : undefined;
  const canQuote = Boolean(onQuote && sourceLines);

  // A range over the whole file marks nothing.
  const lastLine = sourceLines?.at(-1)?.lineNumber;
  const coversFile =
    target.startLine !== undefined &&
    lastLine !== undefined &&
    target.startLine <= 1 &&
    (target.endLine ?? target.startLine) >= lastLine;
  const showHighlight = !coversFile;

  const hovered = useSyncExternalStore(hoveredCodeLink.subscribe, hoveredCodeLink.get);
  const walkthrough = useSyncExternalStore(activeWalkthrough.subscribe, activeWalkthrough.get);
  const stepPlace = walkthrough?.place;
  // A walkthrough step fills its own place in the file it shows and fades the other marks.
  const stepFocus = stepPlace?.target.path === target.path;
  const activeRanges = useMemo(() => {
    if (stepFocus && stepPlace) return stepPlace.range ? [stepPlace.range] : [];
    const range = targetRange(target);
    return range ? [range] : [];
  }, [stepFocus, stepPlace, target]);
  const hoverRange = hovered && hovered.path === target.path ? hovered : null;
  const openMark = useCallback(
    (mark: FileMark) =>
      onOpenFile({
        ...target,
        startLine: mark.startLine,
        endLine: mark.endLine,
        startColumn: mark.startColumn,
        endColumn: mark.endColumn,
      }),
    [onOpenFile, target],
  );

  const quoteSelection = useCallback(() => {
    if (!onQuote || !view || !sourceLines || !selection) return;
    const ref = lineQuote(view.path, sourceLines, selection, target.sessionId);
    if (!ref) return;
    onQuote(ref);
    window.getSelection()?.removeAllRanges();
    setSelection(null);
  }, [onQuote, view, sourceLines, selection, target.sessionId]);

  // On release, text selected in the source view snaps to the whole lines it touches, since
  // whole lines are what Quote sends. A plain click in the code clears the selection.
  const snapTextSelection = (ev: React.PointerEvent) => {
    if (!canQuote || (ev.target instanceof Element && ev.target.closest(".quote-pill"))) return;
    const body = bodyRef.current;
    if (body) {
      const box = body.getBoundingClientRect();
      const half = PILL_HALF_WIDTH;
      setReleaseX(Math.min(Math.max(ev.clientX - box.left, half), box.width - half));
    }
    if (ev.target instanceof Element && ev.target.closest("[data-line-gutter]")) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setSelection(null);
      return;
    }
    const range = sel.getRangeAt(0);
    if (!body?.contains(range.commonAncestorContainer)) return;
    const lines = selectedLineRange(range);
    if (!lines) return;
    sel.removeAllRanges();
    setSelection(lines);
  };

  // Measure where the Quote pill goes: above the first selected line, or below the last one
  // when the selection starts at the top of the file.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!selection || !body) {
      setPillTop(null);
      return;
    }
    const rowTop = (line: number) => {
      const row = body.querySelector<HTMLElement>(`[data-line="${line}"]`);
      if (!row) return null;
      return row.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
    };
    const first = rowTop(selection.startLine);
    if (first === null) {
      setPillTop(null);
      return;
    }
    if (first >= PILL_HEIGHT + PILL_GAP) {
      setPillTop(first - PILL_HEIGHT - PILL_GAP);
      return;
    }
    const lastRow = body.querySelector<HTMLElement>(`[data-line="${selection.endLine}"]`);
    const last = rowTop(selection.endLine) ?? first;
    setPillTop(last + (lastRow?.offsetHeight ?? 0) + PILL_GAP);
  }, [selection]);

  // Q quotes the selected lines unless the reader is typing. It listens in the capture phase so
  // the Dock's type-to-focus does not take the key into the prompt first.
  useEffect(() => {
    if (!selection || !canQuote) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      const typing =
        ev.target instanceof HTMLElement &&
        (ev.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName));
      if (ev.key !== "q" || typing || ev.metaKey || ev.ctrlKey || ev.altKey) return;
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

  // Reload the open file each time the agent may have changed it.
  useEffect(() => {
    if (!viewPath || target.artifactId) return;
    let seen = fileChanges.version(sessionId, viewPath);
    return fileChanges.subscribe(() => {
      const now = fileChanges.version(sessionId, viewPath);
      if (now === seen) return;
      seen = now;
      setReloadTick((n) => n + 1);
    });
  }, [sessionId, viewPath, target.artifactId]);
  const openFromView = useCallback(
    (next: FileTarget, options?: OpenFileOptions) =>
      onOpenFile(
        {
          ...(viewPath ? resolveLinkFromFile(next, viewPath) : next),
          ...(target.sessionId && !next.sessionId ? { sessionId: target.sessionId } : {}),
        },
        options,
      ),
    [onOpenFile, viewPath, target.sessionId],
  );
  // Links in a Markdown preview open in this drawer instead of navigating the browser to the path.
  const viewerContext = useMemo<FileViewerContextValue>(
    () => ({
      sessionId,
      openFile: openFromView,
      fetchFile: (filePath, range, signal) => fetchSessionFile(sessionId, filePath, range, signal),
      fetchDiff: (req, signal) => fetchSessionDiff(sessionId, req, signal),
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
    void navigator.clipboard?.writeText(full).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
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
          <span title={view?.path ?? target.path} {...stylex.props(styles.title)}>
            {displayPath}
          </span>
          {lineRange && <span {...stylex.props(styles.badge)}>{lineRange}</span>}
          {view?.kind === "code" && view.language !== "text" && (
            <span {...stylex.props(styles.badge)}>{view.language}</span>
          )}
          {view && "size" in view && (
            <span {...stylex.props(styles.badge)}>{formatBytes(view.size)}</span>
          )}
        </div>

        <div {...stylex.props(styles.actions)}>
          {walkthrough && (
            <fieldset aria-label="Walkthrough" {...stylex.props(styles.stepper)}>
              <Button
                variant="icon"
                size="small"
                onClick={() => walkthrough.go(walkthrough.step - 1)}
                disabled={walkthrough.step === 0}
                title="Previous step"
                aria-label="Previous step"
              >
                <AppIcon name="previous" size={14} />
              </Button>
              <span {...stylex.props(styles.stepCount)}>
                {walkthrough.step + 1}/{walkthrough.count}
              </span>
              <Button
                variant="icon"
                size="small"
                onClick={() => walkthrough.go(walkthrough.step + 1)}
                disabled={walkthrough.step === walkthrough.count - 1}
                title="Next step"
                aria-label="Next step"
              >
                <AppIcon name="next" size={14} />
              </Button>
            </fieldset>
          )}
          {(view?.kind === "markdown" || view?.kind === "html" || view?.kind === "patch") && (
            <div {...stylex.props(styles.segmented)}>
              <button
                type="button"
                onClick={() => setMode("preview")}
                {...stylex.props(
                  styles.segBtn,
                  focus.ring,
                  mode === "preview" && styles.segBtnActive,
                )}
              >
                Preview
              </button>
              <button
                type="button"
                onClick={() => setMode("source")}
                {...stylex.props(
                  styles.segBtn,
                  focus.ring,
                  mode === "source" && styles.segBtnActive,
                )}
              >
                Source
              </button>
            </div>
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
        {error && <div {...stylex.props(styles.errorBox)}>{error}</div>}
        {view && (
          <FileViewerContext value={viewerContext}>
            <FileView
              view={view}
              highlightStart={showHighlight ? target.startLine : undefined}
              highlightEnd={showHighlight ? target.endLine : undefined}
              mode={mode}
              onOpenFile={openFromView}
              selection={canQuote ? selection : null}
              onSelectLines={canQuote ? setSelection : undefined}
              revealKey={target}
              marks={target.marks}
              hoverRange={hoverRange}
              onOpenMark={openMark}
              activeRanges={activeRanges}
              fadeInactive={stepFocus}
            />
          </FileViewerContext>
        )}
        {canQuote && selection && pillTop !== null && (
          <QuotePill
            top={pillTop}
            left={releaseX ?? PILL_DEFAULT_X}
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
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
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
  stepper: {
    display: "inline-flex",
    alignItems: "center",
    marginBlock: 0,
    marginInline: 0,
    paddingBlock: 0,
    paddingInline: 0,
    borderWidth: 0,
  },
  stepCount: {
    minWidth: 28,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    textAlign: "center",
    fontVariantNumeric: "tabular-nums",
  },
  segmented: {
    display: "inline-flex",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.borderControl,
    borderRadius: radius.sm,
    overflow: "hidden",
  },
  segBtn: {
    paddingBlock: space.xxs,
    paddingInline: space.sm,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: theme.textMuted,
    fontFamily: theme.sans,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.tight,
    cursor: "pointer",
  },
  segBtnActive: {
    backgroundColor: theme.surfaceHover,
    color: theme.text,
    fontWeight: fontWeight.medium,
  },
  body: {
    position: "relative",
    flex: 1,
    minHeight: 0,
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
  errorBox: {
    margin: space.md,
    padding: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.errorBorder,
    backgroundColor: theme.errorSurface,
    color: theme.error,
    borderRadius: radius.md,
    fontSize: fontSize.xs,
  },
});
