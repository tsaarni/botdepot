/** The props that controls share: what names and describes one, and what a choice offers. */

/** Connects a control to the label and the description beside it. */
export interface FieldProps {
  /** The control's own id, which the `<label for>` that names it points to. */
  id?: string;
  /** The id of the label. */
  labelledBy?: string;
  /** The ids of the description and of any error, separated by spaces. */
  describedBy?: string;
}

/** The `FieldProps` that a row with a visible label gives to its control. */
export interface RowFieldProps extends FieldProps {
  id: string;
  labelledBy: string;
}

/** One value that a control offers, and the text it shows for it. */
export interface Option<T extends string> {
  value: T;
  label: string;
}

/**
 * The attributes of `FieldProps` for an element that a `<label for>` can name, such as a button or
 * an input. With an `id` that label is its name, so `labelledBy` must not name it a second time.
 */
export function labelableAttributes({ id, labelledBy, describedBy }: FieldProps) {
  return {
    id,
    "aria-labelledby": id ? undefined : labelledBy,
    "aria-describedby": describedBy,
  };
}
