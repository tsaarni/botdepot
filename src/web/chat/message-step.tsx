/**
 * `MessageStep`: a message between agents in a team, sent by this session's agent or received
 * from another, folded to one line that names the other end and previews the text.
 */
import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import type { TimelineItem } from "../../protocol/ws-ui.ts";
import { messagePreview, messageRecipient, quoteAuthorLabel } from "../../shared/turns.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Disclosure } from "../controls/disclosure.tsx";
import { AssistantMessage } from "../markdown-renderer.tsx";
import { Breakout } from "../prose/breakout.tsx";
import { styled } from "../style/styled.ts";
import { fontSize, fontWeight, space, theme } from "../style/theme.stylex.ts";

/**
 * One message in the run of this session's agent, as "To @recipient" or "From @sender" and a
 * preview; the full text opens under the line. A message to the user in another session's chat
 * reads "To @user in @host's chat". `userName` is the user's name without the `@`; `you` shows
 * as is. `children` replaces the plain rendering of the text, and `footer` follows it, such as
 * the message's actions.
 */
export function MessageStep({
  item,
  direction,
  userName,
  children,
  footer,
  defaultExpanded = false,
}: {
  item: Extract<TimelineItem, { kind: "agent_message" }>;
  direction: "sent" | "received";
  userName: string;
  children?: ReactNode;
  footer?: ReactNode;
  /** Open the message at first, for one addressed to the user. */
  defaultExpanded?: boolean;
}) {
  const from = item.from;
  const recipient = messageRecipient(from);
  const user = userName === "you" ? "you" : `@${userName}`;
  const other =
    direction === "received"
      ? from?.name
      : recipient &&
        (recipient.kind === "chat" ? `${user} in ${recipient.name}'s chat` : recipient.name);
  const preview = messagePreview(item.text);
  const summary = (
    <>
      <span aria-hidden="true" {...stylex.props(styles.icon)}>
        <AppIcon name="bot" />
        <AppIcon name={direction === "received" ? "messageReceived" : "messageSent"} />
      </span>
      <span {...stylex.props(styles.title)}>
        {direction === "received" ? "From" : "To"}
        {other && ` ${other}`}
      </span>
      {preview && <span {...stylex.props(styles.preview)}>{preview}</span>}
      <time dateTime={new Date(item.timestamp).toISOString()} {...stylex.props(styles.time)}>
        {new Date(item.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
      </time>
    </>
  );
  return (
    <Breakout className="message-step-breakout">
      <div data-item-id={item.id} {...styled("message-step", styles.step)}>
        <Disclosure variant="card" summary={summary} defaultExpanded={defaultExpanded}>
          <div
            data-quote-source="reply"
            data-from-author={quoteAuthorLabel(from)}
            data-from-session-id={from?.sessionId}
            {...stylex.props(styles.body)}
          >
            {children ?? (
              <AssistantMessage text={item.text} blocks={item.blocks} isStreaming={false} />
            )}
          </div>
          {footer}
        </Disclosure>
      </div>
    </Breakout>
  );
}

const styles = stylex.create({
  step: {
    minWidth: 0,
  },
  icon: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xxs,
    flexShrink: 0,
    color: theme.textMuted,
  },
  title: {
    flexShrink: 0,
    color: theme.text,
    fontWeight: fontWeight.medium,
    whiteSpace: "nowrap",
  },
  /** Takes the room left on the line and ends in an ellipsis. */
  preview: {
    flexShrink: 1,
    minWidth: 0,
    overflowX: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: theme.textMuted,
  },
  /** When the message was sent, on the card's right edge. */
  time: {
    flexShrink: 0,
    marginInlineStart: "auto",
    paddingInlineStart: space.sm,
    color: theme.textMuted,
  },
  /** The message in the card, at reading size like the agent's own replies. */
  body: {
    minWidth: 0,
    paddingBlockStart: space.xs,
    color: theme.text,
    fontSize: fontSize.sm,
  },
});
