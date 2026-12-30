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
  useRef,
  useState,
  type WheelEvent,
} from "react";
import type { TurnStop } from "../../../protocol/ws-ui.ts";
import { isEditableTarget } from "../../base/keys.ts";
import { anchorDistance, readScrollAnchor, turnElement } from "../../base/scroll-anchor.ts";
import { focus } from "../../base/style/focus.ts";
import { looks } from "../../base/style/looks.ts";
import { styled } from "../../base/style/styled.ts";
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
} from "../../base/style/theme.stylex.ts";
import { loadTimeline } from "../../data/state/session-store.ts";
import { type RailReturn, sessionView, updateSessionView } from "../../data/state/session-views.ts";
import { AppIcon } from "../../ui/app-icon.tsx";
import { IconButton } from "../../ui/icon-button.tsx";
import { useInlinePopover } from "../../ui/inline-popover.tsx";
import { adjacentStop, railGap, stopIndexAt } from "./rail-stops.ts";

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
  /** The session whose Return target the rail keeps across switches and reloads. */
  sessionId: string;
  /** Every turn, also those that are not loaded. */
  stops: TurnStop[];
  /** The index of the first stop whose turn is loaded; going to one before it loads back to it. */
  loadedFrom: number;
  scrollerRef: RefObject<HTMLDivElement | null>;
}

function formatTime(ts: number | undefined): string {
  return ts ? new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
}

/** How far, in px, the scroller is from showing `origin` at the top; null while its turn is not on the page. */
function distanceTo(scroller: HTMLElement, origin: RailReturn): number | null {
  if (origin.atEnd) return scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
  return anchorDistance(scroller, origin);
}

/**
 * Runs `step` now and on the next two frames, since turns rendered on arrival change the height,
 * and `done` on the frame after, when the scroll events of the last one are over.
 */
function settle(step: () => void, done?: () => void, frames = 2): void {
  step();
  requestAnimationFrame(() => (frames > 0 ? settle(step, done, frames - 1) : done?.()));
}

export const TurnRail = memo(function TurnRail({
  sessionId,
  stops,
  loadedFrom,
  scrollerRef,
}: TurnRailProps) {
  const gap = railGap(stops.length);
  const trackHeight = gap * Math.max(stops.length - 1, 0) + TRACK_PAD_PX * 2;
  const stopIdsKey = stops.map((s) => s.turnId).join(" ");

  const { open: listOpen, setOpen: setListOpen, rootRef: navRef } = useInlinePopover<HTMLElement>();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [visible, setVisible] = useState<[number, number] | null>(null);
  const [pointIndex, setPointIndex] = useState<number | null>(null);
  const [origin, setOrigin] = useState(() => sessionView(sessionId).railReturn ?? null);
  const originRef = useRef(origin);
  const scrubbingRef = useRef(false);
  /** The jump whose turns still load, which itself scrolls the timeline; a later one takes its place. */
  const loadingRef = useRef<object | null>(null);

  const saveOrigin = useCallback(
    (next: RailReturn | null) => {
      originRef.current = next;
      setOrigin(next);
      updateSessionView(sessionId, { railReturn: next ?? undefined });
    },
    [sessionId],
  );
  const clearOrigin = useCallback(() => saveOrigin(null), [saveOrigin]);

  /** Remembers the current spot once per excursion, for the Return button. */
  function rememberOrigin() {
    const scroller = scrollerRef.current;
    if (!scroller || originRef.current) return;
    const anchor = readScrollAnchor(scroller);
    const stop = stops.find((s) => s.turnId === anchor?.turnId);
    if (!anchor || !stop) return;
    saveOrigin({
      ...anchor,
      atEnd: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < ORIGIN_REACHED_PX,
      time: formatTime(stop.timestamp),
      label: stop.label,
    });
  }

  /** Scrolls the timeline, and only the timeline, so a loaded turn's prompt sits near the top. */
  const scrollToTurn = useCallback(
    (turnId: string) => {
      const scroller = scrollerRef.current;
      const turn = scroller && turnElement(scroller, turnId);
      if (!turn) return;
      const target = turn.querySelector(".user-message") ?? turn;
      const offset = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      scroller.scrollTop += offset - JUMP_MARGIN_PX;
    },
    [scrollerRef],
  );

  /** Loads back to `turnId`, then runs `scroll` until the page settles, unless a later jump came. */
  const loadThen = useCallback((turnId: string, scroll: () => void) => {
    const jump = {};
    loadingRef.current = jump;
    const isLatest = () => loadingRef.current === jump;
    void loadTimeline(turnId).then(() =>
      requestAnimationFrame(() =>
        settle(
          () => isLatest() && scroll(),
          () => {
            if (isLatest()) loadingRef.current = null;
          },
        ),
      ),
    );
  }, []);

  const goToStop = useCallback(
    (index: number) => {
      const turnId = stops[index]?.turnId;
      if (!turnId) return;
      if (index < loadedFrom) {
        loadThen(turnId, () => scrollToTurn(turnId));
        return;
      }
      loadingRef.current = null;
      scrollToTurn(turnId);
    },
    [stops, loadedFrom, loadThen, scrollToTurn],
  );

  function jump(index: number) {
    rememberOrigin();
    goToStop(index);
    setListOpen(false);
  }

  function returnToOrigin() {
    const current = originRef.current;
    if (!current) return;
    const scroller = scrollerRef.current;
    clearOrigin();
    if (!scroller) return;
    const scroll = () => {
      scroller.scrollTop += distanceTo(scroller, current) ?? 0;
    };
    if (distanceTo(scroller, current) === null) loadThen(current.turnId, scroll);
    else {
      loadingRef.current = null;
      settle(scroll);
    }
  }

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !stopIdsKey) return;
    const ids = stopIdsKey.split(" ");
    const loaded = ids.slice(loadedFrom);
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
    for (const id of loaded) {
      const el = turnElement(scroller, id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [scrollerRef, stopIdsKey, loadedFrom]);

  // Scrolling back to the remembered spot by hand dismisses Return.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    function onScroll() {
      const current = originRef.current;
      if (!current || !scroller || scrubbingRef.current || loadingRef.current) return;
      const distance = distanceTo(scroller, current);
      // A turn that is on no stop is gone, as after a rewind.
      const reached =
        distance === null
          ? !stopIdsKey.split(" ").includes(current.turnId)
          : Math.abs(distance) < ORIGIN_REACHED_PX;
      if (reached) clearOrigin();
    }
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [scrollerRef, stopIdsKey, clearOrigin]);

  useEffect(() => {
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
      if (isEditableTarget(e.target)) return;
      const scroller = scrollerRef.current;
      if (!scroller || stops.length === 0) return;
      e.preventDefault();
      const first = visible?.[0] ?? loadedFrom;
      if (!stops[first]) return;
      const rect = turnElement(scroller, stops[first].turnId)?.getBoundingClientRect();
      const startIsAbove =
        rect !== undefined && rect.top < scroller.getBoundingClientRect().top - ABOVE_MARGIN_PX;
      goToStop(
        adjacentStop(first, startIsAbove, e.key === "ArrowUp" ? "previous" : "next", stops.length),
      );
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [scrollerRef, stops, loadedFrom, visible, goToStop]);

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
    if (index >= loadedFrom) goToStop(index);
  }

  function onTrackPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!scrubbingRef.current && e.pointerType !== "mouse") return;
    const index = indexAtPointer(e);
    if (index === pointIndex) return;
    setPointIndex(index);
    if (scrubbingRef.current && index >= loadedFrom) goToStop(index);
  }

  /** Turns that are not loaded load where the drag ends, and not along the way. */
  function onTrackPointerUp(e: PointerEvent<HTMLDivElement>) {
    const index = indexAtPointer(e);
    if (scrubbingRef.current && index < loadedFrom) goToStop(index);
    endScrub();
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
        <IconButton
          icon="prompts"
          label="All prompts"
          className="turn-rail-toggle"
          expanded={listOpen}
          aria-controls={listOpen ? "turn-rail-list" : undefined}
          onClick={() => setListOpen((open) => !open)}
          style={listOpen && styles.toggleOpen}
        />

        <div
          aria-hidden="true"
          onPointerDown={onTrackPointerDown}
          onPointerMove={onTrackPointerMove}
          onPointerUp={onTrackPointerUp}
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
        <IconButton
          icon="return"
          label="Return"
          title={`Return to ${origin.time} ${origin.label}`.replace(/\s+/g, " ").trim()}
          className="turn-rail-return"
          onClick={returnToOrigin}
        />
      )}

      {listOpen && (
        <ol id="turn-rail-list" {...styled("turn-rail-list", looks.enter, styles.list)}>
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
                  <span {...stylex.props(looks.truncate, styles.rowLabel)}>{stop.label}</span>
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
    right: `calc((${space.xl3} - ${sizes.controlSmall}) / 2)`,
    width: sizes.controlSmall,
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
  toggleOpen: {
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
