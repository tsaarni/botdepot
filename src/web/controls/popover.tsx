/**
 * `Popover`, the shared anchored floating pane: renders in a portal with viewport-aware placement,
 * focus handling, outside-click / Escape / scroll handling, and BotDepot's canonical raised surface
 * and entrance animation.
 */
import * as stylex from "@stylexjs/stylex";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { styled } from "../style/styled.ts";
import { duration, layer, radius, space, theme } from "../style/theme.stylex.ts";

/** Gap between the anchor and the pane, and between the pane and the window edge. */
const GAP = 6;
const EDGE = 8;
/** Room the pane needs below its anchor before it opens above instead. */
const MIN_ROOM_BELOW = 168;

type Position = { top?: number; bottom?: number; left?: number; right?: number; above: boolean };

/** Places the pane under the anchor, aligned with the side of the anchor that has more room. */
function placePane(rect: DOMRect): Position {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const above = vh - rect.bottom < MIN_ROOM_BELOW && rect.top > vh - rect.bottom;
  const vertical = above ? { bottom: vh - rect.top + GAP } : { top: rect.bottom + GAP };
  const center = rect.left + rect.width / 2;
  const horizontal =
    center > vw / 2
      ? { right: Math.max(EDGE, vw - rect.right) }
      : { left: Math.max(EDGE, rect.left) };
  return { ...vertical, ...horizontal, above };
}

/** Elements that take focus with Tab, in document order. */
const FOCUSABLE =
  'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

/** The enabled items of a menu pane, in order. */
function menuItems(pane: HTMLElement): HTMLElement[] {
  return [...pane.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')];
}

function px(value: number | undefined): string {
  return value === undefined ? "auto" : `${value}px`;
}

export interface PopoverProps {
  anchor: HTMLElement;
  /** Called on Escape or a click outside the pane and its anchor. */
  onClose: () => void;
  role?: "dialog" | "alertdialog" | "menu";
  ariaLabel: string;
  /** Semantic class name kept alongside StyleX classes. */
  className?: string;
  /** Compact padding for item menus (`space.xs`); defaults to standard pane padding (`space.md`). */
  compact?: boolean;
  /** Fixed pane width in px (capped to the viewport); omit for content-sized menus. */
  width?: number;
  children: ReactNode;
}

/**
 * An anchored pane in a portal. Opening moves focus into it (the first menu item, or the first
 * focusable element unless a child took focus itself), and closing returns focus to `anchor`. A
 * `menu` moves between items with the arrow keys, Home, and End, and closes on Tab.
 */
export function Popover({
  anchor,
  onClose,
  role = "dialog",
  ariaLabel,
  className = "popover",
  compact = false,
  width,
  children,
}: PopoverProps) {
  const paneRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(() => placePane(anchor.getBoundingClientRect()));

  // The pane renders at the end of the body, so Tab from the anchor would not reach it.
  useLayoutEffect(() => {
    const pane = paneRef.current;
    if (!pane) return;
    if (!pane.contains(document.activeElement)) {
      const first =
        role === "menu" ? menuItems(pane)[0] : pane.querySelector<HTMLElement>(FOCUSABLE);
      first?.focus();
    }
    return () => {
      // Runs before the pane leaves the DOM, so focus can still be found inside it.
      if (pane.contains(document.activeElement) && anchor.isConnected) anchor.focus();
    };
  }, [anchor, role]);

  useEffect(() => {
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node;
      if (paneRef.current?.contains(target) || anchor.contains(target)) return;
      onClose();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      onClose();
      if (anchor.isConnected) anchor.focus();
    };
    // Follow the anchor while its container scrolls; keep the last place if it is gone.
    const onMove = () => {
      if (anchor.isConnected) setPosition(placePane(anchor.getBoundingClientRect()));
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [anchor, onClose]);

  function onMenuKeyDown(ev: ReactKeyboardEvent<HTMLDivElement>) {
    if (ev.key === "Tab") {
      ev.preventDefault();
      onClose();
      return;
    }
    const items = menuItems(ev.currentTarget);
    const at = items.indexOf(document.activeElement as HTMLElement);
    let next: number;
    if (ev.key === "ArrowDown") next = (at + 1) % items.length;
    else if (ev.key === "ArrowUp") next = (at - 1 + items.length) % items.length;
    else if (ev.key === "Home") next = 0;
    else if (ev.key === "End") next = items.length - 1;
    else return;
    ev.preventDefault();
    // React bubbles portal events through the owner's tree, where lists may handle arrows too.
    ev.stopPropagation();
    items[next]?.focus();
  }

  const { above, ...offsets } = position;
  const fromRight = offsets.right !== undefined;

  const paneProps = {
    ref: paneRef,
    role,
    "aria-label": ariaLabel,
    onKeyDown: role === "menu" ? onMenuKeyDown : undefined,
    ...styled(
      className,
      styles.pane,
      compact ? styles.compact : styles.standard,
      width !== undefined && styles.width(width),
      styles.origin(`${above ? "bottom" : "top"} ${fromRight ? "right" : "left"}`),
      styles.offsets(px(offsets.top), px(offsets.bottom), px(offsets.left), px(offsets.right)),
    ),
  };

  return createPortal(<div {...paneProps}>{children}</div>, document.body);
}

const enter = stylex.keyframes({
  from: { opacity: 0, transform: "scale(0.97)" },
  to: { opacity: 1, transform: "scale(1)" },
});

const styles = stylex.create({
  pane: {
    position: "fixed",
    zIndex: layer.popover,
    boxSizing: "border-box",
    minWidth: 204,
    maxWidth: `calc(100vw - ${EDGE * 2}px)`,
    backgroundColor: theme.surfaceRaised,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.lg,
    boxShadow: theme.shadowRaised,
    color: theme.textBody,
    fontFamily: theme.sans,
    textAlign: "start",
    whiteSpace: "normal",
    animationName: enter,
    animationDuration: duration.fast,
    animationTimingFunction: "ease-out",
  },
  standard: {
    paddingBlock: space.md,
    paddingInline: space.md,
  },
  compact: {
    paddingBlock: space.xs,
    paddingInline: space.xs,
  },
  width: (pxWidth: number) => ({
    width: `min(${pxWidth}px, calc(100vw - ${EDGE * 2}px))`,
  }),
  origin: (origin: string) => ({ transformOrigin: origin }),
  offsets: (top: string, bottom: string, left: string, right: string) => ({
    top,
    bottom,
    left,
    right,
  }),
});
