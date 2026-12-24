/** The steps of a diagram or animation: their progress, the text of each, and the buttons that walk through them. */
import * as stylex from "@stylexjs/stylex";
import { type ReactNode, useContext, useLayoutEffect, useRef } from "react";
import type { PageBehavior } from "../../../shared/document-page.ts";
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { Button } from "../../base/controls/button.tsx";
import { ScriptOnly, StaticPageContext } from "../../base/static-page.tsx";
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
import { buttonBetween, lightButton, stepBar, stepByKey } from "./stepping.ts";

/** What the button that leaves the steps of a diagram is called. */
const SHOW_ALL = "Show all";

/** One step: the ids it focuses, as written, and its rendered text. */
export interface StepItem {
  focus: string[];
  content: ReactNode;
}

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
    lightButton({ previous, next, reset }[buttonBetween(before, active)].current);
  }, [active]);
  return { previous, next, reset };
}

/**
 * A line across the figure with a segment for each step, the text of the shown step, and the
 * buttons, which stay in place while stepping. Before the first step its text shows muted, as what
 * comes next. After a click in here, `←` and `→` step too. Print shows every text and nothing to
 * press, and so does a static page until its script, `document-page/behaviors/steps.ts`, takes
 * `data-all` away. The script then sets the same attributes as the app.
 */
export function StepControls({
  steps,
  active,
  go,
  resetLabel = SHOW_ALL,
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
  const isStatic = useContext(StaticPageContext);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: The keys repeat what the buttons in it do.
    <div
      ref={controls}
      tabIndex={isStatic ? undefined : -1}
      // `detail` is 0 for a click by keyboard, which leaves the focus on its button.
      onClick={(event) => event.detail > 0 && takeFocus()}
      onKeyDown={(event) => {
        if (stepByKey(event, { active, count: steps.length, go })) takeFocus();
      }}
      data-all={isStatic ? "" : undefined}
      data-behavior={isStatic ? ("steps" satisfies PageBehavior) : undefined}
      data-ahead={active === undefined && !isStatic ? "" : undefined}
      {...styled("diagram-steps", styles.steps)}
    >
      <ScriptOnly>
        <div {...stylex.props(styles.line)}>
          {steps.map((_, i) => (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: Steps are positional.
              key={i}
              type="button"
              // The arrows reach every step, so Tab does not stop at each segment.
              tabIndex={-1}
              aria-label={`Step ${i + 1}`}
              data-step={i}
              data-done={active !== undefined && i < active ? "" : undefined}
              {...(active === i ? { "aria-current": "step" } : {})}
              // The text is rendered Markdown, so its plain form is read from the page.
              onPointerEnter={(event) => {
                event.currentTarget.title = `${i + 1}. ${texts.current?.children[i]?.textContent ?? ""}`;
              }}
              onClick={() => go(i)}
              {...stylex.props(styles.segment)}
            >
              <span {...stylex.props(styles.mark)} />
            </button>
          ))}
        </div>
      </ScriptOnly>
      <ol ref={texts} aria-live="polite" {...stylex.props(styles.stepList)}>
        {steps.map((step, i) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: Steps are positional.
            key={i}
            data-shown={i === (active ?? 0) && !isStatic ? "" : undefined}
            {...stylex.props(styles.stepText)}
          >
            {step.content}
          </li>
        ))}
      </ol>
      {isStatic ? (
        <template data-step-bar={resetLabel} />
      ) : (
        <StepBar
          active={active}
          count={steps.length}
          go={go}
          resetLabel={resetLabel}
          buttons={buttons}
        />
      )}
    </div>
  );
}

/** The buttons that walk through the steps, and which step of how many shows. */
export function StepBar({
  active,
  count,
  go,
  resetLabel,
  buttons,
  countText,
}: {
  active: number | undefined;
  count: number;
  go: (step: number | undefined) => void;
  resetLabel: string;
  buttons?: ReturnType<typeof useLitButtons>;
  /** Shown in place of the count, by a page whose script writes the count later. */
  countText?: string;
}) {
  const bar = stepBar(active, count);
  return (
    <div {...stylex.props(styles.stepBar)}>
      <Button
        variant="icon"
        ref={buttons?.previous}
        aria-label="Previous step"
        data-button="previous"
        disabled={bar.previous.disabled}
        onClick={() => go(bar.previous.step)}
      >
        <AppIcon name="previous" />
      </Button>
      <Button
        variant="icon"
        ref={buttons?.next}
        aria-label={bar.next.label}
        data-button="next"
        disabled={bar.next.disabled}
        onClick={() => go(bar.next.step)}
      >
        <span {...stylex.props(styles.nextIcon)}>
          <AppIcon name="next" />
        </span>
      </Button>
      <Button
        variant="icon"
        ref={buttons?.reset}
        aria-label={resetLabel}
        title={resetLabel}
        data-button="reset"
        disabled={bar.reset.disabled}
        onClick={() => go(bar.reset.step)}
      >
        <AppIcon name="rewind" />
      </Button>
      <span aria-live="polite" data-count="" {...stylex.props(styles.stepCount)}>
        {countText ?? bar.count}
      </span>
    </div>
  );
}

/** Below a root with `data-all`: every text shows, as in print. */
const all = ":is([data-all] *)";
/** Below a root with `data-ahead`: no step is open yet. */
const ahead = ":is([data-ahead] *)";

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
    backgroundColor: {
      default: theme.border,
      ":is([data-done] > *)": theme.borderControl,
      ":is([aria-current] > *)": theme.accent,
    },
    transitionProperty: "background-color, height",
    transitionDuration: duration.fast,
  },
  stepBar: {
    display: { default: "flex", [when.print]: "none" },
    alignItems: "center",
    gap: space.xs,
    marginTop: space.sm,
    marginInline: `calc(-1 * ${space.sm})`,
    "--lit-background": theme.accentSurface,
    "--lit-text": theme.accent,
  },
  nextIcon: { display: "inline-flex", color: { default: "inherit", [ahead]: theme.accent } },
  stepCount: {
    marginInlineStart: space.xs,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontVariantNumeric: "tabular-nums",
  },
  // Every step sits in one grid cell, so the list keeps the tallest step's height while stepping.
  stepList: {
    display: { default: "grid", [all]: "block", [when.print]: "block" },
    maxWidth: sizes.textWidth,
    margin: 0,
    paddingInlineStart: { default: 0, [all]: space.xl, [when.print]: space.xl },
    listStylePosition: "outside",
    listStyleType: { default: "none", [all]: "decimal", [when.print]: "decimal" },
  },
  stepText: {
    display: "list-item",
    gridRowStart: 1,
    gridColumnStart: 1,
    visibility: {
      default: "hidden",
      ":is([data-shown])": "visible",
      [all]: "visible",
      [when.print]: "visible",
    },
    marginTop: { default: 0, [all]: space.xs, [when.print]: space.xs },
    color: { default: "inherit", [ahead]: theme.textMuted, [when.print]: theme.textBody },
  },
});
