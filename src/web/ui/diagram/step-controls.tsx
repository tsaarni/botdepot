/** A diagram's steps: the buttons that walk through them, and the text of each. */
import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { Button } from "../../base/controls/button.tsx";
import { styled } from "../../base/style/styled.ts";
import { fontSize, lineHeight, sizes, space, theme, when } from "../../base/style/theme.stylex.ts";

/** One step: the ids it focuses, as written, and its rendered text. */
export interface StepItem {
  focus: string[];
  content: ReactNode;
}

/**
 * The text of the shown step, and below it the previous and next buttons, which stay in place while
 * stepping. Print shows every text and no buttons.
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
  /** The button that leaves the steps. */
  resetLabel?: string;
}) {
  return (
    <div
      {...styled("diagram-steps", styles.steps)}
      {...(active === undefined
        ? {}
        : {
            "data-step": `Step ${active + 1} of ${steps.length}`,
          })}
    >
      <ol aria-live="polite" {...stylex.props(styles.stepList)}>
        {steps.map((step, i) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: Steps are positional.
            key={i}
            {...(active === i ? { "data-active": "" } : {})}
            {...stylex.props(styles.stepText, active === i && styles.stepActive)}
          >
            {step.content}
          </li>
        ))}
      </ol>
      <div {...stylex.props(styles.stepBar)}>
        <Button
          variant="icon"
          aria-label="Previous step"
          disabled={!active}
          onClick={() => go((active ?? 1) - 1)}
        >
          <AppIcon name="previous" />
        </Button>
        <span {...stylex.props(styles.stepCount)}>
          {active === undefined ? `${steps.length} steps` : `Step ${active + 1} of ${steps.length}`}
        </span>
        <Button
          variant="icon"
          aria-label={active === undefined ? "Start steps" : "Next step"}
          disabled={active === steps.length - 1}
          onClick={() => go(active === undefined ? 0 : active + 1)}
        >
          <AppIcon name="next" />
        </Button>
        {active !== undefined && (
          <Button size="small" variant="ghost" onClick={() => go(undefined)}>
            {resetLabel}
          </Button>
        )}
      </div>
    </div>
  );
}

const styles = stylex.create({
  steps: {
    maxWidth: sizes.textWidth,
    marginTop: space.md,
    color: theme.textBody,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },
  stepBar: {
    display: { default: "flex", [when.print]: "none" },
    alignItems: "center",
    gap: space.xs,
    marginTop: space.sm,
    marginInlineStart: `calc(-1 * ${space.sm})`,
  },
  stepCount: {
    minWidth: 92,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    textAlign: "center",
    fontVariantNumeric: "tabular-nums",
  },
  // Every step sits in one grid cell, so the list keeps the tallest step's height while stepping.
  stepList: {
    display: { default: "grid", [when.print]: "block" },
    margin: 0,
    paddingInlineStart: { default: 0, [when.print]: space.xl },
    listStylePosition: "outside",
    listStyleType: { default: "none", [when.print]: "decimal" },
  },
  stepText: {
    display: "list-item",
    gridRowStart: 1,
    gridColumnStart: 1,
    visibility: { default: "hidden", [when.print]: "visible" },
    marginTop: { default: 0, [when.print]: space.xs },
  },
  stepActive: { visibility: "visible" },
});
