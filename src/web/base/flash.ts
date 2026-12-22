/**
 * `flash`: show the reader where a jump landed. Text, a message, or a diagram element gets the
 * accent ring that `#ui:` links draw around the interface, which pulses twice and goes away.
 */
import * as stylex from "@stylexjs/stylex";
import { radius, stroke, theme } from "./style/theme.stylex.ts";

/** How long a flash shows, in ms. */
export const FLASH_MS = 1800;
/** Gap between the target and the ring, in px: `space.xs`. */
export const RING_PAD_PX = 4;

let current: { layer: HTMLElement; timer: number } | undefined;

/**
 * Draw the ring around `target` (around all lines of a text range) inside `scroller`, so it
 * scrolls with the content. A new flash replaces the one still showing.
 */
export function flash(target: Element | Range, scroller: HTMLElement): void {
  if (current) {
    window.clearTimeout(current.timer);
    current.layer.remove();
  }
  // A zero-height positioned layer at the end of the content: a ring placed in it scrolls with the
  // content and paints over it.
  const layer = document.createElement("div");
  layer.className = stylex.props(styles.layer).className ?? "";
  scroller.append(layer);
  const origin = layer.getBoundingClientRect();
  const r = target.getBoundingClientRect();
  if (r.width > 0 && r.height > 0) {
    const ring = document.createElement("div");
    ring.className = stylex.props(styles.place, flashRing.ring).className ?? "";
    ring.style.top = `${r.top - origin.top - RING_PAD_PX}px`;
    ring.style.left = `${r.left - origin.left - RING_PAD_PX}px`;
    ring.style.width = `${r.width + 2 * RING_PAD_PX}px`;
    ring.style.height = `${r.height + 2 * RING_PAD_PX}px`;
    layer.append(ring);
  }
  current = {
    layer,
    timer: window.setTimeout(() => {
      layer.remove();
      if (current?.layer === layer) current = undefined;
    }, FLASH_MS),
  };
}

const pulse = stylex.keyframes({
  "0%": { opacity: 0 },
  "15%": { opacity: 1 },
  "40%": { opacity: 0.35 },
  "65%": { opacity: 1 },
  "100%": { opacity: 0 },
});

/** The flash ring's look and pulse, shared with the `#ui:` spotlight. */
export const flashRing = stylex.create({
  ring: {
    boxSizing: "border-box",
    borderRadius: radius.md,
    borderWidth: stroke.strong,
    borderStyle: "solid",
    borderColor: theme.accentStrong,
    backgroundColor: `color-mix(in srgb, ${theme.accent} 16%, transparent)`,
    boxShadow: `0 0 0 3px color-mix(in srgb, ${theme.accent} 28%, transparent)`,
    animationName: { default: pulse, "@media (prefers-reduced-motion: reduce)": "none" },
    animationDuration: `${FLASH_MS}ms`,
    animationTimingFunction: "ease-in-out",
    animationFillMode: "forwards",
  },
});

const styles = stylex.create({
  layer: {
    position: "relative",
    height: 0,
    pointerEvents: "none",
  },
  place: {
    position: "absolute",
  },
});
