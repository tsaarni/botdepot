/** The card under the code in the file viewer that narrates and steps a reply's code walkthrough. */
import * as stylex from "@stylexjs/stylex";
import { useEffect } from "react";
import type { CodeWalkthrough } from "../code-walkthrough.ts";
import { markColorVars } from "../components/code-mark-badge.tsx";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { focus } from "../style/focus.ts";
import { fontSize, fontWeight, lineHeight, radius, space, theme } from "../style/theme.stylex.ts";

/**
 * The active step's text under the code, with Back, Next, and a dot per step; the step number
 * takes the color of the step's mark. The arrow keys step and Esc ends the walkthrough while the
 * reader is not typing.
 */
export function WalkthroughCard({ walkthrough }: { walkthrough: CodeWalkthrough }) {
  const { step, count, go } = walkthrough;

  // Listens in the capture phase so Esc ends the walkthrough before it closes the viewer.
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const typing =
        ev.target instanceof HTMLElement &&
        (ev.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName));
      if (typing || ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey) return;
      if (ev.key === "ArrowRight") go(step + 1);
      else if (ev.key === "ArrowLeft") go(step - 1);
      else if (ev.key === "Escape") go(undefined);
      else return;
      ev.preventDefault();
      ev.stopPropagation();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [step, go]);

  return (
    <section aria-label="Walkthrough" aria-live="polite" {...stylex.props(styles.card)}>
      <span {...stylex.props(styles.close)}>
        <Button
          variant="icon"
          size="small"
          title="End walkthrough (Esc)"
          aria-label="End walkthrough"
          onClick={() => go(undefined)}
        >
          <AppIcon name="close" size={14} />
        </Button>
      </span>
      <div {...stylex.props(styles.main)}>
        <span style={markColorVars(walkthrough.place?.kind)} {...stylex.props(styles.number)}>
          {step + 1}
        </span>
        <div {...stylex.props(styles.text)}>{walkthrough.content}</div>
      </div>
      <div {...stylex.props(styles.foot)}>
        <span {...stylex.props(styles.dots)}>
          {Array.from({ length: count }, (_, i) => (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: Steps are positional.
              key={i}
              type="button"
              aria-label={`Step ${i + 1}`}
              aria-current={i === step ? "step" : undefined}
              onClick={() => go(i)}
              {...stylex.props(styles.dot, i === step && styles.dotActive, focus.ring)}
            />
          ))}
        </span>
        <span {...stylex.props(styles.count)}>
          {step + 1} of {count}
        </span>
        <span {...stylex.props(styles.nav)}>
          <Button size="small" disabled={step === 0} onClick={() => go(step - 1)}>
            <AppIcon name="previous" size={14} />
            Back
          </Button>
          <Button
            size="small"
            variant="primary"
            disabled={step === count - 1}
            onClick={() => go(step + 1)}
          >
            Next
            <AppIcon name="next" size={14} />
          </Button>
        </span>
      </div>
    </section>
  );
}

const styles = stylex.create({
  // A flex item under the code, which shrinks to end where the card starts.
  card: {
    position: "relative",
    flexShrink: 0,
    marginTop: space.sm,
    marginBottom: space.md,
    marginInline: space.md,
    paddingTop: space.md,
    paddingBottom: space.sm,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.lg,
    backgroundColor: theme.surface,
    boxShadow: theme.shadowRaised,
    fontFamily: theme.sans,
  },
  close: {
    position: "absolute",
    top: space.xs,
    right: space.xs,
  },
  main: {
    display: "flex",
    gap: space.md,
    alignItems: "flex-start",
    paddingInlineEnd: space.xl,
  },
  // Filled in the color of the step's mark, so the text and the mark in the code read as one.
  number: {
    flexShrink: 0,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 22,
    height: 22,
    marginTop: 2,
    borderRadius: radius.full,
    backgroundColor: "var(--mark)",
    color: theme.canvas,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    fontVariantNumeric: "tabular-nums",
  },
  text: {
    minWidth: 0,
    flex: 1,
    color: theme.text,
    fontSize: fontSize.reading,
    lineHeight: lineHeight.relaxed,
  },
  foot: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    marginTop: space.sm,
    paddingInlineStart: `calc(22px + ${space.md})`,
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
  dots: {
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
  },
  dot: {
    width: 6,
    height: 6,
    paddingBlock: 0,
    paddingInline: 0,
    borderWidth: 0,
    borderRadius: radius.full,
    backgroundColor: theme.borderControl,
    cursor: "pointer",
  },
  dotActive: {
    width: 16,
    backgroundColor: theme.accent,
  },
  count: {
    fontVariantNumeric: "tabular-nums",
  },
  nav: {
    display: "inline-flex",
    gap: space.xs,
    marginInlineStart: "auto",
  },
});
