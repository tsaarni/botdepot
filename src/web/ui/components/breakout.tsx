/** `Breakout`, a boxed chat block that starts at its own left edge and snaps its right edge to a step. */
import * as stylex from "@stylexjs/stylex";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { styled } from "../../base/style/styled.ts";
import { sizes } from "../../base/style/theme.stylex.ts";
import { widthStep } from "./width-step.ts";

/**
 * Marks the element whose left edge the width steps are measured from: the timeline frame. It
 * also publishes the steps as the `--width-step` and `--width-frame` custom properties, set from
 * `sizes.stepWidth` and `sizes.frameWidth`, so the theme stays their one source.
 */
export const widthFrameAttribute = "data-width-frame";

/** The width steps the frame publishes, in px, or none outside a frame. */
function frameSteps(frame: HTMLElement): number[] {
  const style = getComputedStyle(frame);
  return ["--width-step", "--width-frame"]
    .map((name) => Number.parseFloat(style.getPropertyValue(name)))
    .filter((step) => Number.isFinite(step));
}

/**
 * A boxed block such as code, a diff, a table, a figure, or a tool card. Its right edge sits on
 * the boxed-width line, or on the frame's right edge when its content needs more room, wherever
 * its left edge is. It never grows wider than its container.
 */
export function Breakout({
  className = "breakout",
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  // Measure the natural width imperatively before paint, then again when content, fonts, or the
  // container width change (streaming text, lazy highlighting, a resized window).
  useLayoutEffect(() => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;
    const fit = () => {
      const frame = el.closest<HTMLElement>(`[${widthFrameAttribute}]`);
      const steps = frame ? frameSteps(frame) : [];
      el.style.width = "fit-content";
      if (!frame || steps.length === 0) return;
      const indent = Math.max(
        0,
        Math.round(el.getBoundingClientRect().left - frame.getBoundingClientRect().left),
      );
      el.style.minWidth = `min(${steps[0] - indent}px, 100%)`;
      el.style.width = `${widthStep(el.offsetWidth, steps, indent)}px`;
    };
    fit();
    let parentWidth = parent.clientWidth;
    const resize = new ResizeObserver(() => {
      if (parent.clientWidth === parentWidth) return;
      parentWidth = parent.clientWidth;
      fit();
    });
    resize.observe(parent);
    const mutation = new MutationObserver(fit);
    mutation.observe(el, { childList: true, subtree: true, characterData: true });
    void document.fonts.ready.then(fit);
    return () => {
      resize.disconnect();
      mutation.disconnect();
    };
  }, []);

  return (
    <div ref={ref} {...styled(className, styles.breakout)}>
      {children}
    </div>
  );
}

const styles = stylex.create({
  breakout: {
    width: "fit-content",
    minWidth: `min(${sizes.stepWidth}, 100%)`,
    maxWidth: "100%",
    justifySelf: "start",
  },
});
