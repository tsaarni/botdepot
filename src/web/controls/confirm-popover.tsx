/**
 * `ConfirmPopover`, the one way to confirm a destructive action: a small raised pane anchored to
 * the button that asked, with a title, one sentence on what happens, and Cancel and confirm
 * buttons. It renders in a portal with fixed position, so no scroll container clips it and the
 * trigger keeps its size.
 */
import * as stylex from "@stylexjs/stylex";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { styled } from "../style/styled.ts";
import {
  duration,
  fontSize,
  fontWeight,
  layer,
  lineHeight,
  radius,
  space,
  theme,
} from "../style/theme.stylex.ts";
import { Button } from "./button.tsx";

/** What to ask, and the button the pane hangs from. */
export interface ConfirmRequest {
  /** Names the request, so the same trigger pressed again closes it instead of reopening. */
  key: string;
  anchor: HTMLElement;
  title: string;
  /** One sentence on what the action does and what stays. */
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
}

export interface ConfirmPopoverProps {
  request: ConfirmRequest;
  /** Called on Cancel, Escape, a click outside, and after confirming. */
  onClose: () => void;
}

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

export function ConfirmPopover({ request, onClose }: ConfirmPopoverProps) {
  const paneRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(() => placePane(request.anchor.getBoundingClientRect()));
  const { anchor } = request;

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
  return createPortal(
    <div
      ref={paneRef}
      role="alertdialog"
      aria-label={request.title}
      {...styled(
        "confirm-popover",
        styles.pane,
        styles.origin(`${above ? "bottom" : "top"} ${fromRight ? "right" : "left"}`),
        styles.offsets(px(offsets.top), px(offsets.bottom), px(offsets.left), px(offsets.right)),
      )}
    >
      <p {...stylex.props(styles.title)}>{request.title}</p>
      <p {...stylex.props(styles.body)}>{request.body}</p>
      <div {...stylex.props(styles.actions)}>
        <Button size="small" variant="ghost" autoFocus onClick={onClose}>
          Cancel
        </Button>
        <Button
          size="small"
          variant="danger"
          onClick={() => {
            onClose();
            request.onConfirm();
          }}
        >
          {request.confirmLabel}
        </Button>
      </div>
    </div>,
    document.body,
  );
}

function px(value: number | undefined): string {
  return value === undefined ? "auto" : `${value}px`;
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
    width: `min(288px, calc(100vw - ${EDGE * 2}px))`,
    paddingBlock: space.md,
    paddingInline: space.md,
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
  origin: (origin: string) => ({ transformOrigin: origin }),
  offsets: (top: string, bottom: string, left: string, right: string) => ({
    top,
    bottom,
    left,
    right,
  }),
  title: {
    marginBlock: 0,
    color: theme.text,
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
    lineHeight: lineHeight.tight,
    overflowWrap: "anywhere",
  },
  body: {
    marginBlockStart: space.xs,
    marginBlockEnd: space.md,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },
  actions: {
    display: "flex",
    justifyContent: "flex-end",
    gap: space.sm,
  },
});
