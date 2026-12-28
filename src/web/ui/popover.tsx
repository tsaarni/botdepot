/**
 * `Popover`, the shared anchored floating pane: renders in a portal with viewport-aware placement,
 * focus handling, outside-click / Escape / scroll handling, and BotDepot's canonical raised surface
 * and entrance animation.
 */

import * as stylex from "@stylexjs/stylex";
import {
  type KeyboardEventHandler,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { looks } from "../base/style/looks.ts";
import { styled } from "../base/style/styled.ts";
import { space, theme } from "../base/style/theme.stylex.ts";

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

function px(value: number | undefined): string {
  return value === undefined ? "auto" : `${value}px`;
}

export interface PopoverProps {
  anchor: HTMLElement;
  /** Called on Escape or a click outside the pane and its anchor. */
  onClose: () => void;
  role?: "dialog" | "alertdialog" | "menu";
  /** The pane's name for screen readers. */
  label: string;
  /** Semantic class name kept alongside StyleX classes. */
  className?: string;
  /** Only the thin padding around the rows of a `Menu`, in place of the usual one. */
  compact?: boolean;
  /** Fixed pane width in px (capped to the viewport); omit for content-sized menus. */
  width?: number;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  children: ReactNode;
}

/**
 * An anchored pane in a portal. Opening moves focus to its first focusable element, unless a child
 * took focus itself, and closing returns focus to `anchor`. `Menu` builds on it for commands.
 */
export function Popover({
  anchor,
  onClose,
  role = "dialog",
  label,
  className = "popover",
  compact = false,
  width,
  onKeyDown,
  children,
}: PopoverProps) {
  const paneRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(() => placePane(anchor.getBoundingClientRect()));

  // The pane renders at the end of the body, so Tab from the anchor would not reach it.
  useLayoutEffect(() => {
    const pane = paneRef.current;
    if (!pane) return;
    if (!pane.contains(document.activeElement)) pane.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    return () => {
      // Runs before the pane leaves the DOM, so focus can still be found inside it.
      if (pane.contains(document.activeElement) && anchor.isConnected) anchor.focus();
    };
  }, [anchor]);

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

  const { above, ...offsets } = position;
  const fromRight = offsets.right !== undefined;

  const paneProps = {
    ref: paneRef,
    role,
    "aria-label": label,
    onKeyDown,
    ...styled(
      className,
      looks.raisedPane,
      styles.pane,
      !compact && styles.standard,
      width !== undefined && styles.width(width),
      styles.origin(`${above ? "bottom" : "top"} ${fromRight ? "right" : "left"}`),
      styles.offsets(px(offsets.top), px(offsets.bottom), px(offsets.left), px(offsets.right)),
    ),
  };

  return createPortal(<div {...paneProps}>{children}</div>, document.body);
}

const styles = stylex.create({
  pane: {
    position: "fixed",
    boxSizing: "border-box",
    minWidth: 204,
    maxWidth: `calc(100vw - ${EDGE * 2}px)`,
    color: theme.textBody,
    fontFamily: theme.sans,
    textAlign: "start",
    whiteSpace: "normal",
  },
  standard: {
    paddingBlock: space.md,
    paddingInline: space.md,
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
