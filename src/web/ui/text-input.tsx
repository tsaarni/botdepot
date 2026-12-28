/** `TextInput`, the settings page's one-line or multi-line text field. */
import * as stylex from "@stylexjs/stylex";
import { focus } from "../base/style/focus.ts";
import { styled } from "../base/style/styled.ts";
import { fontSize, lineHeight, radius, sizes, space, theme } from "../base/style/theme.stylex.ts";
import { type FieldProps, labelableAttributes } from "./control-props.ts";

export interface TextInputProps extends FieldProps {
  value: string;
  placeholder?: string;
  /** Monospace, for commands, paths, and tokens. */
  mono?: boolean;
  multiline?: boolean;
  /** Shows a number keypad on touch screens. */
  numeric?: boolean;
  /** The field's name, when no `<label>` gives it. */
  label?: string;
  /** Makes it a search field: the id of the `listbox` with its results. */
  resultsId?: string;
  onChange: (value: string) => void;
}

export function TextInput({
  value,
  placeholder,
  mono,
  multiline,
  numeric,
  label,
  resultsId,
  onChange,
  ...field
}: TextInputProps) {
  const props = {
    ...labelableAttributes(field),
    value,
    placeholder,
    spellCheck: false,
    "aria-label": label,
    ...(resultsId && {
      role: "combobox",
      "aria-controls": resultsId,
      "aria-expanded": false,
      "aria-autocomplete": "list" as const,
    }),
    ...styled(
      "text-input",
      styles.input,
      mono && styles.mono,
      multiline && styles.textarea,
      focus.ring,
    ),
  };
  return multiline ? (
    <textarea
      rows={Math.max(2, value.split("\n").length)}
      onChange={(e) => onChange(e.target.value)}
      {...props}
    />
  ) : (
    <input
      autoComplete="off"
      inputMode={numeric ? "numeric" : undefined}
      onChange={(e) => onChange(e.target.value)}
      {...props}
    />
  );
}

const styles = stylex.create({
  input: {
    boxSizing: "border-box",
    width: "100%",
    minWidth: 0,
    minHeight: sizes.control,
    paddingBlock: space.xs,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: theme.borderControl, ":focus": theme.accent },
    borderRadius: radius.md,
    backgroundColor: theme.canvas,
    color: theme.text,
    fontFamily: theme.sans,
    fontSize: fontSize.sm,
    outline: "none",
  },
  mono: {
    fontFamily: theme.mono,
  },
  textarea: {
    resize: "vertical",
    lineHeight: lineHeight.normal,
  },
});
