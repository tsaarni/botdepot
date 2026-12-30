/** `ListDialog`, a raised pane over the page with a field on top, a list that scrolls, and a footer. */
import * as stylex from "@stylexjs/stylex";
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
} from "react";
import { looks } from "../base/style/looks.ts";
import { sizes, space, theme, when } from "../base/style/theme.stylex.ts";

export interface ListDialogProps {
  /** The dialog's name for screen readers. */
  label: string;
  /** Set to the dialog, to reach the field and the rows in it. */
  dialogRef: RefObject<HTMLDialogElement | null>;
  /** The field, which gets the focus. */
  field: ReactNode;
  footer: ReactNode;
  /** The rows of the list. */
  children: ReactNode;
  onKeyDown: (ev: KeyboardEvent) => void;
  onMouseMove?: (ev: MouseEvent) => void;
  /** Escape, or a click beside it. */
  onClose: () => void;
}

export function ListDialog({
  label,
  dialogRef,
  field,
  footer,
  children,
  onKeyDown,
  onMouseMove,
  onClose,
}: ListDialogProps) {
  // Closing it, before React removes it, gives the focus back.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, [dialogRef]);

  return (
    <dialog
      ref={dialogRef}
      aria-label={label}
      onKeyDown={onKeyDown}
      onMouseMove={onMouseMove}
      onCancel={(ev) => {
        ev.preventDefault();
        onClose();
      }}
      onClick={(ev) => {
        // The pane fills the dialog, so a click on the dialog itself is one beside it.
        if (ev.target === ev.currentTarget) onClose();
      }}
      {...stylex.props(styles.dialog)}
    >
      <div {...stylex.props(looks.raisedPane, styles.pane)}>
        {field}
        <div {...stylex.props(styles.list)}>{children}</div>
        <div {...stylex.props(styles.footer)}>{footer}</div>
      </div>
    </dialog>
  );
}

const styles = stylex.create({
  dialog: {
    boxSizing: "border-box",
    width: `calc(100% - 2 * ${space.md})`,
    maxWidth: sizes.textWidth,
    marginTop: { default: "10vh", [when.smallScreen]: space.xl3 },
    marginBottom: "auto",
    marginInline: "auto",
    padding: 0,
    overflow: "visible",
    borderWidth: 0,
    backgroundColor: "transparent",
    color: theme.text,
    "::backdrop": { backgroundColor: theme.scrim },
  },
  pane: {
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "column",
    width: "100%",
    maxHeight: "75dvh",
    transformOrigin: "top center",
  },
  list: { flex: 1, minHeight: 0, overflowY: "auto", scrollbarWidth: "thin" },
  footer: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    marginTop: space.xs,
    paddingTop: space.xs,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: theme.border,
  },
});
