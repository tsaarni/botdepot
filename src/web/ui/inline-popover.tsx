/**
 * `InlinePopover`, a raised pane that opens in place, above or below its trigger, and
 * `useInlinePopover` for its open state. Unlike `Popover`, it stays in the page at its trigger, so
 * the dock keeps the focus, and Tab goes on from the trigger into the pane.
 */
import * as stylex from "@stylexjs/stylex";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";
import { looks } from "../base/style/looks.ts";
import { styled } from "../base/style/styled.ts";
import { sizes, space } from "../base/style/theme.stylex.ts";

/**
 * The open state of a pane in place. While open (or `forceOpen`), a press outside `rootRef` closes
 * it, and Escape closes it and returns focus to `triggerRef`. `onClose` runs on every close.
 */
export function useInlinePopover<Root extends HTMLElement = HTMLDivElement>(
  onClose?: () => void,
  forceOpen = false,
) {
  const [opened, setOpen] = useState(false);
  const open = opened || forceOpen;
  const rootRef = useRef<Root>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const close = (returnFocus: boolean) => {
    setOpen(false);
    onClose?.();
    if (returnFocus) triggerRef.current?.focus();
  };
  const dismiss = useEffectEvent(close);
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: PointerEvent) => {
      if (!rootRef.current?.contains(ev.target as Node)) dismiss(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.key !== "Escape") return;
      ev.preventDefault();
      dismiss(true);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);
  const toggle = () => (open ? close(false) : setOpen(true));
  return { open, setOpen, close, toggle, rootRef, triggerRef };
}

export interface InlinePopoverProps {
  /** The pane's name for screen readers. */
  label: string;
  /** Semantic class name, such as `model-menu`. */
  className?: string;
  /**
   * `above-start` opens up from a composer control, `below-end` down from a top-bar one, and
   * `below-start` down from a page control.
   */
  placement: "above-start" | "below-end" | "below-start";
  /** Size to the content, up to the usual width, for short lists in narrow places such as the drawer. */
  fit?: boolean;
  children: ReactNode;
}

export function InlinePopover({
  label,
  className = "inline-popover",
  placement,
  fit,
  children,
}: InlinePopoverProps) {
  return (
    <div
      role="dialog"
      aria-label={label}
      {...styled(
        className,
        looks.raisedPane,
        styles.pane,
        fit && styles.fit,
        placements[placement],
      )}
    >
      {children}
    </div>
  );
}

const styles = stylex.create({
  pane: {
    position: "absolute",
    display: "flex",
    flexDirection: "column",
    width: `min(${sizes.popoverWidth}, 86vw)`,
    maxHeight: "65dvh",
  },
  fit: {
    width: "max-content",
    maxWidth: `min(${sizes.popoverWidth}, 86vw)`,
  },
  above: {
    left: 0,
    bottom: `calc(100% + ${space.sm})`,
    transformOrigin: "bottom left",
  },
  belowEnd: {
    right: 0,
    top: `calc(100% + ${space.xs})`,
    transformOrigin: "top right",
  },
  belowStart: {
    left: 0,
    top: `calc(100% + ${space.xs})`,
    transformOrigin: "top left",
  },
});

const placements = {
  "above-start": styles.above,
  "below-end": styles.belowEnd,
  "below-start": styles.belowStart,
};
