/** The steps of a diagram or animation: their progress, the text of each, and the buttons that walk through them. */
import * as stylex from "@stylexjs/stylex";
import { type KeyboardEvent, type ReactNode, useContext, useLayoutEffect, useRef } from "react";
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { Button } from "../../base/controls/button.tsx";
import { StaticPageContext } from "../../base/static-page.ts";
import { styled } from "../../base/style/styled.ts";
import {
  duration,
  fontSize,
  lineHeight,
  sizes,
  space,
  theme,
  when,
} from "../../base/style/theme.stylex.ts";

/** One step: the ids it focuses, as written, and its rendered text. */
export interface StepItem {
  focus: string[];
  content: ReactNode;
}

/**
 * Moves one step on `→` or `←`, as the buttons do, and takes the key. False for any other key, or
 * one with a modifier.
 */
export function stepByKey(
  event: KeyboardEvent,
  { active, count, go }: { active: number | undefined; count: number; go: (step: number) => void },
): boolean {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return false;
  event.preventDefault();
  const step = event.key === "ArrowRight" ? (active ?? -1) + 1 : (active ?? 0) - 1;
  if (step >= 0 && step < count) go(step);
  return true;
}

/** How long a button stays lit after its step, in ms. */
const LIT_MS = 150;

/**
 * Lights the button that leads from the step shown before to `active`, whatever made the move: a
 * click, a key here or in the figure, or an animation's own frame. Returns the refs of the buttons.
 */
function useLitButtons(active: number | undefined) {
  const previous = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const reset = useRef<HTMLButtonElement>(null);
  const shown = useRef(active);
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = active;
    if (before === active) return;
    const button =
      active === undefined ? reset : before === undefined || active > before ? next : previous;
    // Opaque, since the button may have turned disabled with this step.
    const lit = { backgroundColor: theme.accentSurface, color: theme.accent, opacity: 1 };
    // The same look at both ends: it goes on and off without a fade.
    button.current?.animate([lit, lit], LIT_MS);
  }, [active]);
  return { previous, next, reset };
}

/**
 * A line across the figure with a segment for each step, the text of the shown step, and the
 * buttons, which stay in place while stepping. Before the first step its text shows muted, as what
 * comes next. After a click in here, `←` and `→` step too. Print and a static page show every text
 * and nothing to press.
 */
export function StepControls({
  steps,
  active,
  go,
  resetLabel = "Show all",
}: {
  steps: StepItem[];
  active: number | undefined;
  go: (step: number | undefined) => void;
  /** Names the button that leaves the steps. */
  resetLabel?: string;
}) {
  const texts = useRef<HTMLOListElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  // A button that turns disabled under the focus would swallow the arrow keys.
  const takeFocus = () => controls.current?.focus({ preventScroll: true });
  const buttons = useLitButtons(active);
  const started = active !== undefined;
  const isStatic = useContext(StaticPageContext);
  if (isStatic) {
    return (
      <ol {...styled("diagram-steps", styles.steps, styles.allSteps)}>
        {steps.map((step, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: Steps are positional.
          <li key={i} {...stylex.props(styles.listedStep)}>
            {step.content}
          </li>
        ))}
      </ol>
    );
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: The keys repeat what the buttons in it do.
    <div
      ref={controls}
      tabIndex={-1}
      // `detail` is 0 for a click by keyboard, which leaves the focus on its button.
      onClick={(event) => event.detail > 0 && takeFocus()}
      onKeyDown={(event) => {
        if (stepByKey(event, { active, count: steps.length, go })) takeFocus();
      }}
      {...styled("diagram-steps", styles.steps)}
    >
      <div {...stylex.props(styles.line)}>
        {steps.map((_, i) => (
          <button
            // biome-ignore lint/suspicious/noArrayIndexKey: Steps are positional.
            key={i}
            type="button"
            // The arrows reach every step, so Tab does not stop at each segment.
            tabIndex={-1}
            aria-label={`Step ${i + 1}`}
            {...(active === i ? { "aria-current": "step" } : {})}
            // The text is rendered Markdown, so its plain form is read from the page.
            onPointerEnter={(event) => {
              event.currentTarget.title = `${i + 1}. ${texts.current?.children[i]?.textContent ?? ""}`;
            }}
            onClick={() => go(i)}
            {...stylex.props(styles.segment)}
          >
            <span
              {...stylex.props(
                styles.mark,
                started && i < active && styles.markDone,
                active === i && styles.markActive,
              )}
            />
          </button>
        ))}
      </div>
      <ol ref={texts} aria-live="polite" {...stylex.props(styles.stepList)}>
        {steps.map((step, i) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: Steps are positional.
            key={i}
            {...stylex.props(
              styles.stepText,
              i === (active ?? 0) && styles.stepShown,
              !started && styles.stepAhead,
            )}
          >
            {step.content}
          </li>
        ))}
      </ol>
      <div {...stylex.props(styles.stepBar)}>
        <Button
          variant="icon"
          ref={buttons.previous}
          aria-label="Previous step"
          disabled={!active}
          onClick={() => go((active ?? 1) - 1)}
        >
          <AppIcon name="previous" />
        </Button>
        <Button
          variant="icon"
          ref={buttons.next}
          aria-label={started ? "Next step" : "Start steps"}
          disabled={active === steps.length - 1}
          onClick={() => go(started ? active + 1 : 0)}
        >
          <span {...stylex.props(styles.icon, !started && styles.iconStart)}>
            <AppIcon name="next" />
          </span>
        </Button>
        <Button
          variant="icon"
          ref={buttons.reset}
          aria-label={resetLabel}
          title={resetLabel}
          disabled={!started}
          onClick={() => go(undefined)}
        >
          <AppIcon name="rewind" />
        </Button>
        <span aria-live="polite" {...stylex.props(styles.stepCount)}>
          {started ? `${active + 1} / ${steps.length}` : `${steps.length} steps`}
        </span>
      </div>
    </div>
  );
}

const styles = stylex.create({
  steps: {
    marginTop: space.md,
    color: theme.textBody,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
    // Focus only lets the arrow keys through; the line shows what they do.
    outlineStyle: "none",
  },
  /** Spans the card, past its padding. */
  line: {
    display: { default: "flex", [when.print]: "none" },
    gap: space.xxs,
    marginInline: `calc(-1 * ${space.lg})`,
    marginBottom: space.xs,
    opacity: { default: 0.4, ":hover": 1 },
    transitionProperty: "opacity",
    transitionDuration: duration.fast,
  },
  /** Taller than its mark, so it is easy to hit. */
  segment: {
    display: "flex",
    alignItems: "center",
    flexGrow: 1,
    flexBasis: 0,
    minWidth: 0,
    height: space.lg,
    paddingBlock: 0,
    paddingInline: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    cursor: "pointer",
    "--mark-height": { default: space.xxs, ":hover": space.xs },
  },
  mark: {
    flexGrow: 1,
    height: "var(--mark-height)",
    backgroundColor: theme.border,
    transitionProperty: "background-color, height",
    transitionDuration: duration.fast,
  },
  markDone: { backgroundColor: theme.borderControl },
  markActive: { backgroundColor: theme.accent },
  stepBar: {
    display: { default: "flex", [when.print]: "none" },
    alignItems: "center",
    gap: space.xs,
    marginTop: space.sm,
    marginInline: `calc(-1 * ${space.sm})`,
  },
  icon: { display: "inline-flex" },
  iconStart: { color: theme.accent },
  stepCount: {
    marginInlineStart: space.xs,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontVariantNumeric: "tabular-nums",
  },
  // Every step sits in one grid cell, so the list keeps the tallest step's height while stepping.
  stepList: {
    display: { default: "grid", [when.print]: "block" },
    maxWidth: sizes.textWidth,
    margin: 0,
    paddingInlineStart: { default: 0, [when.print]: space.xl },
    listStylePosition: "outside",
    listStyleType: { default: "none", [when.print]: "decimal" },
  },
  /** A static page: the list as print shows it. */
  allSteps: {
    maxWidth: sizes.textWidth,
    marginBottom: 0,
    paddingInlineStart: space.xl,
  },
  listedStep: { marginTop: space.xs },
  stepText: {
    display: "list-item",
    gridRowStart: 1,
    gridColumnStart: 1,
    visibility: { default: "hidden", [when.print]: "visible" },
    marginTop: { default: 0, [when.print]: space.xs },
  },
  stepShown: { visibility: "visible" },
  stepAhead: { color: { default: theme.textMuted, [when.print]: theme.textBody } },
});
