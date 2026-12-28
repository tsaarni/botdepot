/** `SegmentedControl`, a one-line choice between a few named values, labelled by the row that holds it. */

import * as stylex from "@stylexjs/stylex";
import { type KeyboardEvent, useRef } from "react";
import { stepIndex } from "../base/keys.ts";
import { focus } from "../base/style/focus.ts";
import { styled } from "../base/style/styled.ts";
import {
  duration,
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
} from "../base/style/theme.stylex.ts";
import { AppIcon, type AppIconName } from "./app-icon.tsx";
import type { FieldProps, Option } from "./control-props.ts";

export interface SegmentedOption<T extends string> extends Option<T> {
  /** Shown in place of the label, which is then the tooltip and the name for screen readers. */
  icon?: AppIconName;
}

export interface SegmentedControlProps<T extends string> extends FieldProps {
  /** Undefined, or a value that is not among the options, when nothing is chosen yet. */
  value: T | undefined;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
  /** The control's name, when no element beside it shows one. */
  label?: string;
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  id,
  labelledBy,
  label,
  describedBy,
}: SegmentedControlProps<T>) {
  const groupRef = useRef<HTMLDivElement>(null);
  const selectedIndex = options.findIndex((o) => o.value === value);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const nextIndex = stepIndex(e.key, Math.max(selectedIndex, 0), options.length, "both");
    if (nextIndex === undefined) return;
    e.preventDefault();
    const next = options[nextIndex];
    onChange(next.value);
    const radios = groupRef.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    radios?.[nextIndex]?.focus();
  }

  return (
    <div
      ref={groupRef}
      id={id}
      role="radiogroup"
      // A `<label for>` cannot name this element.
      aria-labelledby={labelledBy}
      aria-label={label}
      aria-describedby={describedBy}
      onKeyDown={onKeyDown}
      {...styled("segmented-control", styles.track)}
    >
      {options.map((option, idx) => {
        const selected = option.value === value;
        const tabbable = selected || (selectedIndex < 0 && idx === 0);
        return (
          // biome-ignore lint/a11y/useSemanticElements: segmented control is a custom radiogroup with roving tabIndex.
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={tabbable ? 0 : -1}
            aria-label={option.icon && option.label}
            title={option.icon && option.label}
            onClick={() => onChange(option.value)}
            {...stylex.props(styles.segment, option.icon && styles.iconSegment, focus.ring)}
          >
            {option.icon ? <AppIcon name={option.icon} /> : option.label}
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
    // By attribute, which the script of an exported page sets too.
    backgroundColor: {
      default: "transparent",
      ":hover": theme.surfaceHover,
      ":is([aria-checked=true])": theme.surfaceHover,
    },
    color: {
      default: theme.textMuted,
      ":hover": theme.text,
      ":is([aria-checked=true])": theme.text,
    },
    fontFamily: theme.sans,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.snug,
    whiteSpace: "nowrap",
    cursor: "pointer",
    transitionProperty: "background-color, color",
    transitionDuration: duration.fast,
  },
  iconSegment: {
    boxSizing: "border-box",
    width: sizes.controlSmall,
    /** With the track's padding and border, the control is as high as a small button. */
    height: `calc(${sizes.controlSmall} - ${space.xxs} * 2 - 2px)`,
    paddingBlock: 0,
    paddingInline: 0,
  },
});
