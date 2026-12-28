/**
 * `ConfirmPopover`, the one way to confirm a destructive action or retry a failed one: a small
 * raised pane anchored to the button that asked, with a title, one sentence on what happens, and
 * Cancel and confirm buttons. Built on `Popover`.
 */
import * as stylex from "@stylexjs/stylex";
import { fontSize, fontWeight, lineHeight, space, theme } from "../base/style/theme.stylex.ts";
import { Button } from "./button.tsx";
import { Popover } from "./popover.tsx";

/** What to ask, and the button the pane hangs from. */
export interface ConfirmRequest {
  /** Names the request, so the same trigger pressed again closes it instead of reopening. */
  key: string;
  anchor: HTMLElement;
  title: string;
  /** One sentence on what the action does and what stays, or why it failed. */
  body: string;
  confirmLabel: string;
  /** `primary` for an action that is safe to repeat, such as retrying; `danger` by default. */
  confirmVariant?: "primary" | "danger";
  onConfirm: () => void;
}

export interface ConfirmPopoverProps {
  request: ConfirmRequest;
  /** Called on Cancel, Escape, a click outside, and after confirming. */
  onClose: () => void;
}

export function ConfirmPopover({ request, onClose }: ConfirmPopoverProps) {
  return (
    <Popover
      anchor={request.anchor}
      onClose={onClose}
      role="alertdialog"
      ariaLabel={request.title}
      className="confirm-popover"
      width={288}
    >
      <p {...stylex.props(styles.title)}>{request.title}</p>
      <p {...stylex.props(styles.body)}>{request.body}</p>
      <div {...stylex.props(styles.actions)}>
        <Button size="small" variant="ghost" autoFocus onClick={onClose}>
          Cancel
        </Button>
        <Button
          size="small"
          variant={request.confirmVariant ?? "danger"}
          onClick={() => {
            onClose();
            request.onConfirm();
          }}
        >
          {request.confirmLabel}
        </Button>
      </div>
    </Popover>
  );
}

const styles = stylex.create({
  title: {
    marginBlock: 0,
    color: theme.text,
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
    lineHeight: lineHeight.tight,
    overflowWrap: "anywhere",
  },
  body: {
    marginBlockStart: space.xs,
    marginBlockEnd: space.md,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },
  actions: {
    display: "flex",
    justifyContent: "flex-end",
    gap: space.sm,
  },
});
