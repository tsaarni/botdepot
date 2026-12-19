/** Context and portal overlay for hovering and clicking `#ui:<spot>` links in assistant replies. */
import * as stylex from "@stylexjs/stylex";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { UI_SPOTS, type UiSpotId } from "../../shared/ui-spots.ts";
import { styled } from "../style/styled.ts";
import {
  duration,
  fontSize,
  fontWeight,
  layer,
  radius,
  sizes,
  space,
  stroke,
  theme,
  when,
} from "../style/theme.stylex.ts";

export interface UiSpotlightContextValue {
  /** Outline a UI spot while its link is hovered or focused (never opens collapsed chrome). */
  previewSpot: (spot: UiSpotId | null) => void;
  /** Flash a UI spot on click, revealing collapsed chrome (such as the Dock or drawer) if needed. */
  flashSpot: (spot: UiSpotId) => void;
}

const UiSpotlightContext = createContext<UiSpotlightContextValue | null>(null);

export function useUiSpotlight(): UiSpotlightContextValue | null {
  return useContext(UiSpotlightContext);
}

/** What the ring outlines: a measured element, or where the closed File viewer will open. */
type SpotlightTarget =
  | { kind: "element"; top: number; left: number; width: number; height: number }
  | { kind: "file-viewer-placeholder" };

type SpotlightRect = SpotlightTarget & { mode: "preview" | "flash"; spot: UiSpotId };

const FLASH_DURATION_MS = 1800;
/** Gap between the target and the ring: `space.xs`. */
const RING_PAD_PX = 4;

/** Find a visible `[data-ui-spot]` element, falling back to its configured fallback spot if hidden. */
function findSpotElement(spot: UiSpotId): HTMLElement | null {
  const tryFind = (id: UiSpotId): HTMLElement | null => {
    const el = document.querySelector<HTMLElement>(`[data-ui-spot="${CSS.escape(id)}"]`);
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return el;
  };
  const direct = tryFind(spot);
  if (direct) return direct;
  const meta = UI_SPOTS[spot] as { fallback?: UiSpotId };
  return meta.fallback ? tryFind(meta.fallback) : null;
}

function measureSpot(spot: UiSpotId, mode: "preview" | "flash"): SpotlightRect | null {
  const el = findSpotElement(spot);
  if (el) {
    const r = el.getBoundingClientRect();
    const top = Math.max(0, r.top - RING_PAD_PX);
    const left = Math.max(0, r.left - RING_PAD_PX);
    return {
      kind: "element",
      top,
      left,
      width: Math.min(window.innerWidth, r.right + RING_PAD_PX) - left,
      height: Math.min(window.innerHeight, r.bottom + RING_PAD_PX) - top,
      mode,
      spot,
    };
  }
  if (spot === "file-viewer") return { kind: "file-viewer-placeholder", mode, spot };
  return null;
}

/** Same position and size, so re-measuring does not re-render. */
function sameRect(a: SpotlightRect | null, b: SpotlightRect | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.spot !== b.spot || a.mode !== b.mode || a.kind !== b.kind) return false;
  if (a.kind === "element" && b.kind === "element") {
    return a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height;
  }
  return true;
}

export interface UiSpotlightProviderProps {
  /** Optional hook to reveal collapsed chrome (e.g. open drawer or expand dock) before flashing. */
  onRevealSpot?: (spot: UiSpotId) => void;
  children: ReactNode;
}

export function UiSpotlightProvider({ onRevealSpot, children }: UiSpotlightProviderProps) {
  const [rect, setRect] = useState<SpotlightRect | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  useEffect(() => () => clearTimers(), [clearTimers]);

  const shownSpot = rect?.spot;
  const shownMode = rect?.mode;
  // Follow the target while the ring is shown: scrolling, resizing, and chrome that animates in
  // (the sessions drawer slides in after the ring is first measured).
  useEffect(() => {
    if (!shownSpot || !shownMode) return;
    let frame: number | null = null;
    const remeasure = () => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        const next = measureSpot(shownSpot, shownMode);
        setRect((prev) => (sameRect(prev, next) ? prev : next));
      });
    };
    const options = { capture: true, passive: true };
    window.addEventListener("scroll", remeasure, options);
    window.addEventListener("resize", remeasure, options);
    document.addEventListener("animationend", remeasure, options);
    document.addEventListener("transitionend", remeasure, options);
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", remeasure, options);
      window.removeEventListener("resize", remeasure, options);
      document.removeEventListener("animationend", remeasure, options);
      document.removeEventListener("transitionend", remeasure, options);
    };
  }, [shownSpot, shownMode]);

  const previewSpot = useCallback((spot: UiSpotId | null) => {
    // Don't interrupt an active click-flash with mouse-leave.
    if (flashTimerRef.current !== null) return;
    if (!spot) {
      setRect(null);
      return;
    }
    setRect(measureSpot(spot, "preview"));
  }, []);

  const flashSpot = useCallback(
    (spot: UiSpotId) => {
      clearTimers();
      onRevealSpot?.(spot);
      // Wait two animation frames so newly revealed chrome (drawer or expanded dock) has laid out.
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = window.requestAnimationFrame(() => {
          rafRef.current = null;
          const measured = measureSpot(spot, "flash");
          setRect(measured);
          if (!measured) return;
          flashTimerRef.current = window.setTimeout(() => {
            flashTimerRef.current = null;
            setRect(null);
          }, FLASH_DURATION_MS);
        });
      });
    },
    [clearTimers, onRevealSpot],
  );

  const value = useMemo<UiSpotlightContextValue>(
    () => ({ previewSpot, flashSpot }),
    [previewSpot, flashSpot],
  );

  return (
    <UiSpotlightContext value={value}>
      {children}
      {rect &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            aria-hidden="true"
            data-ui-spotlight={rect.spot}
            data-spotlight-mode={rect.mode}
            {...styled(
              "ui-spotlight-ring",
              styles.ring,
              rect.mode === "flash" ? styles.flash : styles.preview,
              rect.kind === "element" && styles.animated,
              rect.kind === "element" &&
                styles.at(`${rect.top}px`, `${rect.left}px`, `${rect.width}px`, `${rect.height}px`),
              rect.kind === "file-viewer-placeholder" && styles.placeholder,
            )}
          >
            {rect.kind === "file-viewer-placeholder" && (
              <span {...stylex.props(styles.placeholderPill)}>File viewer opens here</span>
            )}
          </div>,
          document.body,
        )}
    </UiSpotlightContext>
  );
}

const styles = stylex.create({
  ring: {
    position: "fixed",
    zIndex: layer.toast,
    pointerEvents: "none",
    boxSizing: "border-box",
    borderRadius: radius.md,
    borderWidth: stroke.strong,
    borderStyle: "solid",
  },
  preview: {
    borderColor: theme.accent,
    backgroundColor: `color-mix(in srgb, ${theme.accent} 8%, transparent)`,
    boxShadow: `0 0 0 1px color-mix(in srgb, ${theme.accent} 25%, transparent)`,
  },
  flash: {
    borderColor: theme.accentStrong,
    backgroundColor: `color-mix(in srgb, ${theme.accent} 16%, transparent)`,
    boxShadow: `0 0 0 3px color-mix(in srgb, ${theme.accent} 28%, transparent)`,
  },
  /** Where `FileDrawer` opens: its default width, capped like the pane, full width on small screens. */
  placeholder: {
    insetBlock: space.xs,
    right: space.xs,
    width: {
      default: `min(${sizes.fileViewerWidth}, 75vw)`,
      [when.smallScreen]: `calc(100vw - 2 * ${space.xs})`,
    },
    borderStyle: "dashed",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  /** The measured element box plus the ring gap. */
  at: (top: string, left: string, width: string, height: string) => ({ top, left, width, height }),
  placeholderPill: {
    paddingBlock: space.xs,
    paddingInline: space.md,
    borderRadius: radius.full,
    backgroundColor: theme.surfaceRaised,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.accent,
    color: theme.text,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
  },
  animated: {
    transitionProperty: "top, left, width, height, opacity",
    transitionDuration: duration.fast,
    transitionTimingFunction: "ease-out",
  },
});
