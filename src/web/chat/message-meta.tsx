/**
 * `MessageMeta`, the quiet row under a prompt or a reply that shows on hover: when it was sent
 * ("5m ago", with the date and time when not today), for a reply how long the turn took, then Copy
 * and, for a reply, Rewind as icons.
 */
import * as stylex from "@stylexjs/stylex";
import { memo, useEffect, useState } from "react";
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
  rewind?: { disabled: boolean; onRewind: () => void };
  /** Shown for a finished reply: copy the session up to it into a new one, listed in the drawer. */
  onCopySession?: () => void;
}

/** Put on the message's container, so hovering anywhere over the message shows its row. */
export const messageMetaHost = stylex.defaultMarker();

export const MessageMeta = memo(function MessageMeta({
  ts,
  text,
  align,
  durationMs,
  rewind,
  onCopySession,
}: MessageMetaProps) {
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  /** Set briefly after Copy to a new session, like `copied`. */
  const [branched, setBranched] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), REFRESH_MS);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), COPIED_MS);
    return () => window.clearTimeout(id);
  }, [copied]);

  useEffect(() => {
    if (!branched) return;
    const id = window.setTimeout(() => setBranched(false), COPIED_MS);
    return () => window.clearTimeout(id);
  }, [branched]);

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
        (confirming || copied || branched) && styles.rowShown,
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
          took {formatDuration(durationMs)}
        </span>
      )}
      <IconAction
        icon={copied ? "check" : "copy"}
        label={copied ? "Copied" : "Copy"}
        onClick={copy}
      />
      {rewind &&
        (confirming ? (
          <>
            <span {...stylex.props(styles.confirm)}>Rewind to here?</span>
            <IconAction
              icon="check"
              label="Rewind to here"
              tone="danger"
              disabled={rewind.disabled}
              onClick={() => {
                setConfirming(false);
                rewind.onRewind();
              }}
            />
            <IconAction icon="close" label="Cancel" onClick={() => setConfirming(false)} />
          </>
        ) : (
          <IconAction
            icon="rewind"
            label={
              rewind.disabled ? "Rewind (wait for the agent to finish)" : "Rewind to this reply"
            }
            disabled={rewind.disabled}
            onClick={() => setConfirming(true)}
          />
        ))}
      {onCopySession && !confirming && (
        <IconAction
          icon={branched ? "check" : "branch"}
          label={branched ? "Copied to a new session" : "Copy to a new session"}
          onClick={() => {
            onCopySession();
            setBranched(true);
          }}
        />
      )}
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
  confirm: {
    marginInlineStart: space.xs,
    color: theme.textBody,
  },
  time: {
    marginInlineEnd: space.xs,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
});
