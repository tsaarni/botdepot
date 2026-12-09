/**
 * `MessageMeta`, the quiet row under a prompt or a reply that shows on hover: when it was sent
 * ("5m ago", with the date and time when not today), for a reply how long the turn took, then Copy
 * and, for a prompt, Edit or, for a reply, Rewind as icons; Rewind asks in a `ConfirmPopover`.
 */
import * as stylex from "@stylexjs/stylex";
import { memo, useCallback, useEffect, useState } from "react";
import { ConfirmPopover, type ConfirmRequest } from "../controls/confirm-popover.tsx";
import { IconAction } from "../controls/icon-action.tsx";
import { styled } from "../style/styled.ts";
import { duration, fontSize, lineHeight, space, theme, when } from "../style/theme.stylex.ts";
import { formatDuration, messageTimeLabel } from "../turns.ts";

/** How often the time words are refreshed; the finest unit they show is a minute. */
const REFRESH_MS = 15_000;
/** How long Copy shows its check mark. */
const COPIED_MS = 1500;

export interface MessageMetaProps {
  ts: number;
  /** The text Copy puts on the clipboard. */
  text: string;
  /** `end` lines the row up under a right-aligned prompt. */
  align: "start" | "end";
  /** For a finished reply: how long the turn took, from the prompt to the end of the reply. */
  durationMs?: number;
  /** Shown for a reply the conversation can rewind to; disabled while a turn runs. */
  rewind?: { disabled: boolean; hasGuestMessages?: boolean; onRewind: () => void };
  /** Shown for a prompt the conversation can rewind to before; loads it into the composer. */
  onEdit?: () => void;
  /** Shown on replies when the session has linked guests to attach the whole reply as a chip. */
  onQuote?: () => void;
}

/** Put on the message's container, so hovering anywhere over the message shows its row. */
export const messageMetaHost = stylex.defaultMarker();

export const MessageMeta = memo(function MessageMeta({
  ts,
  text,
  align,
  durationMs,
  rewind,
  onEdit,
  onQuote,
}: MessageMetaProps) {
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const closeConfirm = useCallback(() => setConfirm(null), []);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), REFRESH_MS);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), COPIED_MS);
    return () => window.clearTimeout(id);
  }, [copied]);

  function copy() {
    void navigator.clipboard?.writeText(text).then(() => setCopied(true));
  }

  return (
    <div
      {...styled(
        "message-meta",
        styles.row,
        align === "end" && styles.rowEnd,
        align === "start" && styles.rowStart,
        (confirm || copied) && styles.rowShown,
      )}
    >
      <time
        dateTime={new Date(ts).toISOString()}
        title={new Date(ts).toLocaleString()}
        {...stylex.props(styles.time)}
      >
        {messageTimeLabel(ts, now)}
      </time>
      {durationMs !== undefined && (
        <span title="Time from the prompt to the end of the reply" {...stylex.props(styles.time)}>
          · took {formatDuration(durationMs)}
        </span>
      )}
      <IconAction
        icon={copied ? "check" : "copy"}
        label={copied ? "Copied" : "Copy"}
        onClick={copy}
      />
      {onQuote && <IconAction icon="quote" label="Quote" onClick={onQuote} />}
      {onEdit && <IconAction icon="edit" label="Edit in the composer" onClick={onEdit} />}
      {rewind && (
        <IconAction
          icon="rewind"
          label={rewind.disabled ? "Rewind (wait for the agent to finish)" : "Rewind to this reply"}
          disabled={rewind.disabled}
          expanded={confirm !== null}
          onClick={(ev) =>
            setConfirm(
              confirm
                ? null
                : {
                    key: "rewind",
                    anchor: ev.currentTarget,
                    title: "Rewind to this reply?",
                    body: rewind.hasGuestMessages
                      ? "Keeps this reply and drops every prompt and reply after it (including guest messages in this timeline; guest sessions stay untouched)."
                      : "Keeps this reply and drops every prompt and reply after it.",
                    confirmLabel: "Rewind",
                    onConfirm: rewind.onRewind,
                  },
            )
          }
        />
      )}
      {confirm && <ConfirmPopover request={confirm} onClose={closeConfirm} />}
    </div>
  );
});

const styles = stylex.create({
  /** Hidden until the message is hovered or the row has focus; always shown on touch screens. */
  row: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    minHeight: space.xl2,
    marginTop: `calc(-1 * ${space.xs})`,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
    opacity: {
      default: 0,
      [stylex.when.ancestor(":hover", messageMetaHost)]: 1,
      ":focus-within": 1,
      [when.noHover]: 1,
      [when.print]: 0,
    },
    transitionProperty: "opacity",
    transitionDuration: duration.fast,
    transitionTimingFunction: "ease-out",
  },
  rowEnd: {
    justifyContent: "flex-end",
  },
  /** Under a reply's last paragraph, which has no box of its own, the row needs room above it. */
  rowStart: {
    marginTop: space.xs,
  },
  rowShown: {
    opacity: 1,
  },
  time: {
    marginInlineEnd: space.xs,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
});
