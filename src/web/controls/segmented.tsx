/** `Segmented`, a one-line choice between a few named values, labelled by the row that holds it. */
import * as stylex from "@stylexjs/stylex";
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
import { AppIcon } from "./app-icon.tsx";

export interface SegmentedProps {
  value: string;
  choices: readonly ConfigOptionChoice[];
  onPick: (value: string) => void;
  /** The id of the element that names the setting. */
  labelledBy?: string;
  describedBy?: string;
}

export function Segmented({ value, choices, onPick, labelledBy, describedBy }: SegmentedProps) {
  return (
    <fieldset
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      {...styled("segmented", styles.track)}
    >
      {choices.map((choice) => {
        const selected = choice.value === value;
        return (
          <button
            key={choice.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onPick(choice.value)}
            {...stylex.props(styles.segment, focus.ring, selected && styles.selected)}
          >
            {selected && <AppIcon name="check" size={12} />}
            {choice.name}
          </button>
        );
      })}
    </fieldset>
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
    borderColor: theme.borderControl,
    borderRadius: radius.md,
    backgroundColor: theme.canvas,
  },
  segment: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    paddingBlock: space.xs,
    paddingInline: space.md,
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
    backgroundColor: { default: theme.accentSurface, ":hover": theme.accentSurface },
    color: { default: theme.accentStrong, ":hover": theme.accentStrong },
  },
});
