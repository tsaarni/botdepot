/** `Segmented`, a one-line choice between a few named values, labelled by the row that holds it. */
import * as stylex from "@stylexjs/stylex";
import { type KeyboardEvent, useRef } from "react";
import type { ConfigOptionChoice } from "../../protocol/ws-ui.ts";
import { focus } from "../style/focus.ts";
import { styled } from "../style/styled.ts";
import {
  duration,
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  space,
  theme,
} from "../style/theme.stylex.ts";

export interface SegmentedProps {
  value: string;
  choices: readonly ConfigOptionChoice[];
  onPick: (value: string) => void;
  /** The id of the element that names the setting. */
  labelledBy?: string;
  describedBy?: string;
}

export function Segmented({ value, choices, onPick, labelledBy, describedBy }: SegmentedProps) {
  const groupRef = useRef<HTMLDivElement>(null);
  const selectedIndex = choices.findIndex((c) => c.value === value);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (choices.length === 0) return;
    const current = Math.max(selectedIndex, 0);
    let nextIndex: number;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      nextIndex = (current + 1) % choices.length;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      nextIndex = (current - 1 + choices.length) % choices.length;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = choices.length - 1;
    } else {
      return;
    }
    e.preventDefault();
    const next = choices[nextIndex];
    onPick(next.value);
    const radios = groupRef.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    radios?.[nextIndex]?.focus();
  }

  return (
    <div
      ref={groupRef}
      role="radiogroup"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onKeyDown={onKeyDown}
      {...styled("segmented", styles.track)}
    >
      {choices.map((choice, idx) => {
        const selected = choice.value === value;
        const tabbable = selected || (selectedIndex < 0 && idx === 0);
        return (
          // biome-ignore lint/a11y/useSemanticElements: segmented control is a custom radiogroup with roving tabIndex.
          <button
            key={choice.value}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={tabbable ? 0 : -1}
            onClick={() => onPick(choice.value)}
            {...stylex.props(styles.segment, focus.ring, selected && styles.selected)}
          >
            {choice.name}
          </button>
        );
      })}
    </div>
  );
}

const styles = stylex.create({
  track: {
    display: "inline-flex",
    minWidth: 0,
    marginBlock: 0,
    marginInline: 0,
    gap: space.xxs,
    paddingBlock: space.xxs,
    paddingInline: space.xxs,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
    backgroundColor: theme.canvas,
  },
  segment: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    paddingBlock: space.xxs,
    paddingInline: space.sm,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
    color: { default: theme.textMuted, ":hover": theme.text },
    fontFamily: theme.sans,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.snug,
    whiteSpace: "nowrap",
    cursor: "pointer",
    transitionProperty: "background-color, color",
    transitionDuration: duration.fast,
  },
  selected: {
    backgroundColor: { default: theme.surfaceHover, ":hover": theme.surfaceHover },
    color: { default: theme.text, ":hover": theme.text },
  },
});
