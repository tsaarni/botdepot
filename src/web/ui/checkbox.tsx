/** `Checkbox`, a theme-styled checkbox backed by a native `<input type="checkbox">`. */
import * as stylex from "@stylexjs/stylex";
import { styled } from "../base/style/styled.ts";
import { duration, radius, theme } from "../base/style/theme.stylex.ts";
import { AppIcon } from "./app-icon.tsx";
import { type FieldProps, labelableAttributes } from "./control-props.ts";

export interface CheckboxProps extends FieldProps {
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

export function Checkbox({ checked, disabled, onChange, ...field }: CheckboxProps) {
  return (
    <span
      {...styled("checkbox", styles.box, checked && styles.checked, disabled && styles.disabled)}
    >
      <input
        {...labelableAttributes(field)}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        {...stylex.props(styles.input)}
      />
      {checked && (
        <span aria-hidden="true" {...stylex.props(styles.mark)}>
          <AppIcon name="check" size={11} />
        </span>
      )}
    </span>
  );
}

const styles = stylex.create({
  box: {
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
    borderRadius: radius.sm,
    backgroundColor: theme.canvas,
    color: theme.canvas,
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
  mark: {
    display: "inline-grid",
    placeItems: "center",
    pointerEvents: "none",
  },
});
