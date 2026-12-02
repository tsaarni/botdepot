/** `Radio`, a theme-styled radio button backed by a native `<input type="radio">`. */
import * as stylex from "@stylexjs/stylex";
import { styled } from "../style/styled.ts";
import { duration, radius, theme } from "../style/theme.stylex.ts";

export interface RadioProps {
  id?: string;
  name: string;
  value: string;
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
}

export function Radio({ id, name, value, checked, disabled, onChange }: RadioProps) {
  return (
    <span
      {...styled("radio", styles.circle, checked && styles.checked, disabled && styles.disabled)}
    >
      <input
        id={id}
        type="radio"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        {...stylex.props(styles.input)}
      />
      {checked && <span aria-hidden="true" {...stylex.props(styles.dot)} />}
    </span>
  );
}

const styles = stylex.create({
  circle: {
    position: "relative",
    display: "inline-grid",
    placeItems: "center",
    flexShrink: 0,
    width: 16,
    height: 16,
    marginTop: 2,
    borderWidth: 1.5,
    borderStyle: "solid",
    borderColor: {
      default: theme.borderControl,
      ":hover": theme.accent,
    },
    borderRadius: radius.full,
    backgroundColor: theme.canvas,
    transitionProperty: "background-color, border-color",
    transitionDuration: duration.fast,
    ":has(:focus-visible)": {
      outlineWidth: 2,
      outlineStyle: "solid",
      outlineColor: theme.accent,
      outlineOffset: 2,
    },
  },
  checked: {
    borderColor: theme.accent,
    backgroundColor: theme.accent,
  },
  disabled: {
    opacity: 0.45,
  },
  input: {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    margin: 0,
    opacity: 0,
    cursor: "pointer",
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: radius.full,
    backgroundColor: theme.canvas,
    pointerEvents: "none",
  },
});
