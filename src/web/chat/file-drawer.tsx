/** Resizable right-side split pane (full-width on small screens) wrapping `<FileView />`. */
import * as stylex from "@stylexjs/stylex";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FileViewResponse } from "../../protocol/rest-api.ts";
import { FileView, formatBytes } from "../components/file-view.tsx";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { resolveLinkFromFile } from "../file-links.ts";
import {
  type FileTarget,
  FileViewerContext,
  type FileViewerContextValue,
  fetchArtifactView,
  fetchSessionDiff,
  fetchSessionFile,
} from "../file-viewer-context.tsx";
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

export interface FileDrawerProps {
  sessionId: string;
  target: FileTarget;
  onOpenFile: (target: FileTarget) => void;
  onClose: () => void;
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
  onClose,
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

  useEffect(() => {
    if (reloadTick < 0) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    const load = target.artifactId
      ? fetchArtifactView(sessionId, target.artifactId, ctrl.signal)
      : fetchSessionFile(sessionId, target.path, undefined, ctrl.signal);
    load
      .then((res) => {
        if (!ctrl.signal.aborted) {
          setView(res);
          setLoading(false);
          setMode(target.startLine !== undefined ? "source" : "preview");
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

  // Escape restores split view first when expanded, otherwise closes the drawer.
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.key !== "Escape") return;
      ev.preventDefault();
      if (expanded) setExpanded(false);
      else onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [expanded, onClose]);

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
  const openFromView = useCallback(
    (next: FileTarget) =>
      onOpenFile({
        ...(viewPath ? resolveLinkFromFile(next, viewPath) : next),
        ...(target.sessionId && !next.sessionId ? { sessionId: target.sessionId } : {}),
      }),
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

      <div {...stylex.props(styles.body)}>
        {loading && !view && <div {...stylex.props(styles.status)}>Loading…</div>}
        {error && <div {...stylex.props(styles.errorBox)}>{error}</div>}
        {view && (
          <FileViewerContext value={viewerContext}>
            <FileView
              view={view}
              highlightStart={target.startLine}
              highlightEnd={target.endLine}
              mode={mode}
              onOpenFile={openFromView}
            />
          </FileViewerContext>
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
