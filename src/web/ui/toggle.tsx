/** `Toggle`, an on/off switch for a boolean setting, labelled by the row that holds it. */
import * as stylex from "@stylexjs/stylex";
import { focus } from "../base/style/focus.ts";
import { styled } from "../base/style/styled.ts";
import { duration, radius, space, theme } from "../base/style/theme.stylex.ts";

export interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  id?: string;
  /** The id of the element that names the setting. */
  labelledBy?: string;
  describedBy?: string;
}

export function Toggle({ checked, onChange, id, labelledBy, describedBy }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onClick={() => onChange(!checked)}
      {...styled("toggle", styles.track, checked && styles.trackOn, focus.ring)}
    >
      <span aria-hidden="true" {...stylex.props(styles.knob, checked && styles.knobOn)} />
    </button>
  );
}

const styles = stylex.create({
  track: {
    position: "relative",
    flexShrink: 0,
    width: 36,
    height: 20,
    paddingBlock: 0,
    paddingInline: 0,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.borderControl,
    borderRadius: radius.full,
    backgroundColor: theme.surface,
    cursor: "pointer",
    transitionProperty: "background-color, border-color",
    transitionDuration: duration.fast,
  },
  trackOn: {
    borderColor: theme.accent,
    backgroundColor: theme.accent,
  },
  knob: {
    position: "absolute",
    top: space.xxs,
    left: space.xxs,
    width: 14,
    height: 14,
    borderRadius: radius.full,
    backgroundColor: theme.textMuted,
    transitionProperty: "transform, background-color",
    transitionDuration: duration.fast,
    transitionTimingFunction: "ease-out",
  },
  knobOn: {
    backgroundColor: theme.canvas,
    transform: "translateX(16px)",
  },
});
