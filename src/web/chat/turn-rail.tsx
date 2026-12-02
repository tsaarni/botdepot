/**
 * `TurnRail`, a scrubber for the timeline at its right edge, in the padding right of the frame so
 * it never covers text: one tick per turn and a band over the turns on screen. It is an overlay
 * fixed to the top of the timeline, so it never moves, and it shows only while the pointer is over
 * that edge, the list is open, or it has focus. Hovering a tick shows its prompt, a click or drag
 * jumps, and a button opens the list of prompts. After a jump a Return button under the rail goes
 * back to where the reader was; it stays visible while the rest fades.
 */
import * as stylex from "@stylexjs/stylex";
import {
  type FocusEvent,
  memo,
  type PointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type WheelEvent,
} from "react";
import { AppIcon } from "../controls/app-icon.tsx";
import { adjacentStop, type RailStop, railGap, railStops, stopIndexAt } from "../rail-stops.ts";
import { focus } from "../style/focus.ts";
import { styled } from "../style/styled.ts";
import {
  duration,
  fontSize,
  layer,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
  when,
} from "../style/theme.stylex.ts";
import type { Turn } from "../turns.ts";

/** Room above and below the first and last tick, in px. */
const TRACK_PAD_PX = 8;
/** How far the on-screen band reaches past its first and last tick, in px. */
const BAND_PAD_PX = 5;
/** Space left above a prompt after a jump, in px. */
const JUMP_MARGIN_PX = 24;
/** Scrolling back within this distance of the remembered spot, in px, dismisses Return. */
const ORIGIN_REACHED_PX = 40;
/** A turn whose top is this far above the viewport counts as started above it, in px. */
const ABOVE_MARGIN_PX = 8;

export interface TurnRailProps {
  turns: Turn[];
  scrollerRef: RefObject<HTMLDivElement | null>;
}

/** Where the reader was, kept by turn rather than by scroll offset: turns rendered later change the timeline's height. */
interface Origin {
  turnId: string;
  /** How far the top of the viewport was below the top of that turn, in px. */
  offset: number;
  /** The reader was at the end of the timeline. */
  atEnd: boolean;
  time: string;
  label: string;
}

function formatTime(ts: number | undefined): string {
  return ts ? new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
}

function turnElement(scroller: HTMLElement, turnId: string): HTMLElement | null {
  return scroller.querySelector(`[data-turn-id="${CSS.escape(turnId)}"]`);
}

/** The index of the last turn that starts at or above the top of the scroller's viewport. */
/** How far, in px, the scroller is from showing `origin` at the top of its viewport. */
function distanceTo(scroller: HTMLElement, origin: Origin): number {
  if (origin.atEnd) return scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
  const turn = turnElement(scroller, origin.turnId);
  if (!turn) return 0;
  return turn.getBoundingClientRect().top + origin.offset - scroller.getBoundingClientRect().top;
}

function turnAtTop(scroller: HTMLElement, stops: RailStop[]): number {
  const top = scroller.getBoundingClientRect().top;
  for (let i = stops.length - 1; i >= 0; i--) {
    const rect = turnElement(scroller, stops[i].turnId)?.getBoundingClientRect();
    if (rect && rect.top - top <= 1) return i;
  }
  return 0;
}

export const TurnRail = memo(function TurnRail({ turns, scrollerRef }: TurnRailProps) {
  const stops = useMemo(() => railStops(turns), [turns]);
  const gap = railGap(stops.length);
  const trackHeight = gap * Math.max(stops.length - 1, 0) + TRACK_PAD_PX * 2;
  const stopIdsKey = stops.map((s) => s.turnId).join(" ");

  const navRef = useRef<HTMLElement>(null);
  const [listOpen, setListOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [visible, setVisible] = useState<[number, number] | null>(null);
  const [pointIndex, setPointIndex] = useState<number | null>(null);
  const [origin, setOrigin] = useState<Origin | null>(null);
  const originRef = useRef<Origin | null>(null);
  const scrubbingRef = useRef(false);

  const clearOrigin = useCallback(() => {
    originRef.current = null;
    setOrigin(null);
  }, []);

  /** Remembers the current spot once per excursion, for the Return button. */
  function rememberOrigin() {
    const scroller = scrollerRef.current;
    if (!scroller || originRef.current) return;
    const stop = stops[turnAtTop(scroller, stops)];
    if (!stop) return;
    const turnTop = turnElement(scroller, stop.turnId)?.getBoundingClientRect().top ?? 0;
    const next: Origin = {
      turnId: stop.turnId,
      offset: scroller.getBoundingClientRect().top - turnTop,
      atEnd: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < ORIGIN_REACHED_PX,
      time: formatTime(stop?.timestamp),
      label: stop?.label ?? "",
    };
    originRef.current = next;
    setOrigin(next);
  }

  /** Scrolls the timeline, and only the timeline, so a turn's prompt sits near the top. */
  const scrollToStop = useCallback(
    (index: number) => {
      const scroller = scrollerRef.current;
      const stop = stops[index];
      if (!scroller || !stop) return;
      const turn = turnElement(scroller, stop.turnId);
      if (!turn) return;
      const target = turn.querySelector(".user-message") ?? turn;
      const offset = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      scroller.scrollTop += offset - JUMP_MARGIN_PX;
    },
    [scrollerRef, stops],
  );

  function jump(index: number) {
    rememberOrigin();
    scrollToStop(index);
    setListOpen(false);
  }

  function returnToOrigin() {
    const current = originRef.current;
    if (!current) return;
    const scroller = scrollerRef.current;
    clearOrigin();
    if (!scroller) return;
    // Turns rendered on arrival change the timeline's height, so settle over two frames.
    const settle = (frames: number) => {
      scroller.scrollTop += distanceTo(scroller, current);
      if (frames > 0) requestAnimationFrame(() => settle(frames - 1));
    };
    settle(2);
  }

  // Track which turns are on screen, for the band and the keyboard steps.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !stopIdsKey) return;
    const ids = stopIdsKey.split(" ");
    const onScreen = new Set<number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const index = ids.indexOf((entry.target as HTMLElement).dataset.turnId ?? "");
          if (index < 0) continue;
          if (entry.isIntersecting) onScreen.add(index);
          else onScreen.delete(index);
        }
        const sorted = [...onScreen].sort((a, b) => a - b);
        setVisible(sorted.length ? [sorted[0], sorted[sorted.length - 1]] : null);
      },
      { root: scroller },
    );
    for (const id of ids) {
      const el = turnElement(scroller, id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [scrollerRef, stopIdsKey]);

  // Scrolling back to the remembered spot by hand dismisses Return.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    function onScroll() {
      const current = originRef.current;
      if (
        current &&
        scroller &&
        !scrubbingRef.current &&
        Math.abs(distanceTo(scroller, current)) < ORIGIN_REACHED_PX
      ) {
        clearOrigin();
      }
    }
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [scrollerRef, clearOrigin]);

  // A click outside or Escape closes the list of prompts.
  useEffect(() => {
    if (!listOpen) return;
    function onPointerDown(e: globalThis.PointerEvent) {
      if (!navRef.current?.contains(e.target as Node)) setListOpen(false);
    }
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        setListOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [listOpen]);

  // Alt+Up and Alt+Down step between prompts.
  useEffect(() => {
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
      const target = e.target as HTMLElement | null;
      if (target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? "")) {
        return;
      }
      const scroller = scrollerRef.current;
      if (!scroller || stops.length === 0) return;
      e.preventDefault();
      const first = visible?.[0] ?? 0;
      const rect = turnElement(scroller, stops[first].turnId)?.getBoundingClientRect();
      const startIsAbove =
        rect !== undefined && rect.top < scroller.getBoundingClientRect().top - ABOVE_MARGIN_PX;
      scrollToStop(
        adjacentStop(first, startIsAbove, e.key === "ArrowUp" ? "previous" : "next", stops.length),
      );
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [scrollerRef, stops, visible, scrollToStop]);

  function indexAtPointer(e: PointerEvent<HTMLDivElement>): number {
    const top = e.currentTarget.getBoundingClientRect().top + TRACK_PAD_PX;
    return stopIndexAt(e.clientY - top, gap, stops.length);
  }

  function onTrackPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubbingRef.current = true;
    rememberOrigin();
    const index = indexAtPointer(e);
    setPointIndex(index);
    scrollToStop(index);
  }

  function onTrackPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!scrubbingRef.current && e.pointerType !== "mouse") return;
    const index = indexAtPointer(e);
    if (index === pointIndex) return;
    setPointIndex(index);
    if (scrubbingRef.current) scrollToStop(index);
  }

  function endScrub() {
    scrubbingRef.current = false;
  }

  /** Wheeling over the rail's edge scrolls the timeline under it. */
  function onWheel(e: WheelEvent<HTMLElement>) {
    if (listOpen) return;
    scrollerRef.current?.scrollBy({ left: e.deltaX, top: e.deltaY });
  }

  function onBlur(e: FocusEvent<HTMLElement>) {
    if (!navRef.current?.contains(e.relatedTarget as Node | null)) setFocused(false);
  }

  if (stops.length === 0) return null;

  const shown = hovered || focused || listOpen || pointIndex !== null;
  const stopTop = (index: number) => TRACK_PAD_PX + index * gap;
  const pointStop = pointIndex === null ? null : stops[pointIndex];

  return (
    <nav
      ref={navRef}
      aria-label="Prompts"
      data-ui-spot="turn-rail"
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse") setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={onBlur}
      onWheel={onWheel}
      {...styled("turn-rail", styles.rail)}
    >
      <div {...styled("turn-rail-body", styles.body, shown && styles.bodyShown)}>
        <button
          type="button"
          aria-expanded={listOpen}
          aria-controls={listOpen ? "turn-rail-list" : undefined}
          title="All prompts"
          onClick={() => setListOpen((open) => !open)}
          {...styled(
            "turn-rail-toggle",
            styles.iconButton,
            listOpen && styles.iconButtonOn,
            focus.ring,
          )}
        >
          <AppIcon name="prompts" />
        </button>

        <div
          aria-hidden="true"
          onPointerDown={onTrackPointerDown}
          onPointerMove={onTrackPointerMove}
          onPointerUp={endScrub}
          onPointerCancel={endScrub}
          onPointerLeave={() => {
            if (!scrubbingRef.current) setPointIndex(null);
          }}
          style={{ height: trackHeight }}
          {...styled("turn-rail-track", styles.track)}
        >
          {visible && (
            <div
              style={{
                top: stopTop(visible[0]) - BAND_PAD_PX,
                height: (visible[1] - visible[0]) * gap + BAND_PAD_PX * 2,
              }}
              {...stylex.props(styles.band)}
            />
          )}
          {stops.map((stop, index) => {
            const onScreen = visible !== null && index >= visible[0] && index <= visible[1];
            return (
              <div
                key={stop.turnId}
                style={{ top: stopTop(index) }}
                {...stylex.props(
                  styles.tick,
                  onScreen && styles.tickOnScreen,
                  index === pointIndex && styles.tickPointed,
                )}
              />
            );
          })}
          {pointStop && pointIndex !== null && !listOpen && (
            <div style={{ top: stopTop(pointIndex) }} {...styled("turn-rail-label", styles.label)}>
              <span {...stylex.props(styles.time)}>{formatTime(pointStop.timestamp)}</span>
              <span {...stylex.props(styles.labelText)}>{pointStop.label}</span>
            </div>
          )}
        </div>
      </div>

      {origin && (
        <button
          type="button"
          aria-label="Return"
          title={`Return to ${origin.time} ${origin.label}`.replace(/\s+/g, " ").trim()}
          onClick={returnToOrigin}
          {...styled("turn-rail-return", styles.iconButton, focus.ring)}
        >
          <AppIcon name="return" />
        </button>
      )}

      {listOpen && (
        <ol id="turn-rail-list" {...styled("turn-rail-list", styles.list)}>
          {stops.map((stop, index) => {
            const onScreen = visible !== null && index >= visible[0] && index <= visible[1];
            return (
              <li key={stop.turnId}>
                <button
                  type="button"
                  onClick={() => jump(index)}
                  {...stylex.props(styles.row, onScreen && styles.rowOnScreen, focus.ring)}
                >
                  <span {...stylex.props(styles.time, styles.rowTime)}>
                    {formatTime(stop.timestamp)}
                  </span>
                  <span {...stylex.props(styles.rowLabel)}>{stop.label}</span>
                  {stop.mark && (
                    <span {...stylex.props(styles.rowMark)}>
                      <AppIcon name={markIcons[stop.mark]} />
                      {markLabels[stop.mark]}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </nav>
  );
});

const markIcons = { running: "running", error: "failed", edit: "edit" } as const;
const markLabels = { running: "running", error: "error", edit: "edits" } as const;

const styles = stylex.create({
  /** A strip down the gap right of the frame: the area that shows the rail on hover. */
  rail: {
    display: {
      default: "flex",
      [when.narrow]: "none",
      [when.noHover]: "none",
      [when.print]: "none",
    },
    flexDirection: "column",
    alignItems: "center",
    gap: space.xs,
    position: "absolute",
    zIndex: layer.raised,
    top: 0,
    bottom: 0,
    // Centred in the timeline's right padding (`space.xl3`), so it stays by the window's right edge
    // at any width.
    right: `calc(${space.xl3} / 2 - ${space.xl} / 2)`,
    width: space.xl,
    paddingTop: space.lg,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.snug,
  },
  /** The list button and the ticks, faded out until the rail is in use. */
  body: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: space.xs,
    width: space.lg,
    opacity: 0,
    transitionProperty: "opacity",
    transitionDuration: duration.slow,
    transitionDelay: "300ms",
    transitionTimingFunction: "ease-out",
  },
  bodyShown: {
    opacity: 1,
    transitionDuration: duration.fast,
    transitionDelay: "0ms",
  },
  track: {
    position: "relative",
    width: "100%",
    cursor: "pointer",
    touchAction: "none",
    userSelect: "none",
  },
  band: {
    position: "absolute",
    insetInline: 0,
    borderRadius: radius.sm,
    backgroundColor: theme.surfaceHover,
    transitionProperty: "top, height",
    transitionDuration: duration.fast,
    transitionTimingFunction: "ease-out",
  },
  tick: {
    position: "absolute",
    left: "50%",
    width: 6,
    height: 2,
    marginLeft: -3,
    marginTop: -1,
    borderRadius: radius.full,
    backgroundColor: theme.borderStrong,
  },
  tickOnScreen: {
    width: 10,
    marginLeft: -5,
    backgroundColor: theme.textMuted,
  },
  tickPointed: {
    width: 12,
    marginLeft: -6,
    backgroundColor: theme.text,
  },
  /** The pointed prompt, left of the rail, on one line. */
  label: {
    position: "absolute",
    right: `calc(100% + ${space.xs})`,
    display: "flex",
    gap: space.sm,
    maxWidth: sizes.popoverWidth,
    paddingBlock: space.xxs,
    paddingInline: space.sm,
    transform: "translateY(-50%)",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
    backgroundColor: theme.surfaceRaised,
    boxShadow: theme.shadowOverlay,
    color: theme.text,
    fontSize: fontSize.xs,
    whiteSpace: "nowrap",
    pointerEvents: "none",
  },
  labelText: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  iconButton: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: space.xl,
    height: space.xl,
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.md,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
    color: { default: theme.textMuted, ":hover": theme.text },
    cursor: "pointer",
  },
  iconButtonOn: {
    backgroundColor: theme.surfaceHover,
    color: theme.text,
  },
  time: {
    color: theme.textMuted,
    fontVariantNumeric: "tabular-nums",
  },
  /** The list of prompts, left of the rail beside its button; it opens only from the button. */
  list: {
    position: "absolute",
    top: space.lg,
    right: `calc(100% + ${space.xs})`,
    width: sizes.dialogWidth,
    maxHeight: `calc(100% - var(--dock-cover, 0px) - ${space.xl2})`,
    overflowY: "auto",
    marginBlock: 0,
    padding: space.xs,
    listStyleType: "none",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.lg,
    backgroundColor: theme.canvas,
    boxShadow: theme.shadowOverlay,
    transformOrigin: "top right",
    animationName: stylex.keyframes({
      from: { opacity: 0, transform: "scale(0.97)" },
    }),
    animationDuration: duration.fast,
    animationTimingFunction: "ease-out",
  },
  row: {
    display: "flex",
    alignItems: "baseline",
    gap: space.sm,
    width: "100%",
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderWidth: 0,
    borderRadius: radius.md,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
    color: { default: theme.textMuted, ":hover": theme.text },
    fontFamily: "inherit",
    fontSize: fontSize.sm,
    lineHeight: lineHeight.snug,
    textAlign: "start",
    cursor: "pointer",
  },
  rowOnScreen: {
    color: theme.text,
  },
  rowTime: {
    flexShrink: 0,
    width: space.xl3,
    fontSize: fontSize.xs,
  },
  rowLabel: {
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  rowMark: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xxs,
    flexShrink: 0,
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
});
