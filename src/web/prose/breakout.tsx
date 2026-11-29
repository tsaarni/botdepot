/** `Breakout`, a wide chat block that starts at the text edge and snaps its width to a step. */
import * as stylex from "@stylexjs/stylex";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { styled } from "../style/styled.ts";
import { sizes } from "../style/theme.stylex.ts";
import { widthStep } from "../width-step.ts";

/**
 * A block such as code, a diff, a table, or a figure. It is as wide as its content rounded up to
 * a width step, and never narrower than the text column or wider than its container.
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
      el.style.width = "fit-content";
      el.style.width = `${widthStep(el.offsetWidth)}px`;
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
    minWidth: `min(${sizes.textWidth}, 100%)`,
    maxWidth: "100%",
    justifySelf: "start",
  },
});
