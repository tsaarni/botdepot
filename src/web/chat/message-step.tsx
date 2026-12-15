/**
 * `MessageStep`: a message between agents in a team, sent by this session's agent or received
 * from another, folded to one line that names the other end and previews the text.
 */
import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import type { TimelineItem } from "../../protocol/ws-ui.ts";
import { Disclosure } from "../controls/disclosure.tsx";
import { AssistantMessage } from "../mdx-renderer.tsx";
import { styled } from "../style/styled.ts";
import { fontWeight, radius, sizes, space, theme } from "../style/theme.stylex.ts";
import { messagePreview, messageRecipient, quoteAuthorLabel } from "../turns.ts";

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
}: {
  item: Extract<TimelineItem, { kind: "agent_message" }>;
  direction: "sent" | "received";
  userName: string;
  children?: ReactNode;
  footer?: ReactNode;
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
    <span {...stylex.props(styles.summary)}>
      <span {...stylex.props(styles.name)}>
        {direction === "received" ? "From" : "To"}
        {other && ` ${other}`}
      </span>
      {preview && <span {...stylex.props(styles.preview)}>{preview}</span>}
    </span>
  );
  return (
    <div data-item-id={item.id} {...styled("message-step", styles.step)}>
      <Disclosure summary={summary}>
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
  );
}

const styles = stylex.create({
  step: {
    minWidth: 0,
  },
  summary: {
    display: "flex",
    alignItems: "baseline",
    gap: space.xs,
    minWidth: 0,
    overflowX: "hidden",
    whiteSpace: "nowrap",
  },
  name: {
    flexShrink: 0,
    color: theme.textBody,
    fontWeight: fontWeight.medium,
  },
  /** Takes the room left on the line and ends in an ellipsis. */
  preview: {
    flexShrink: 1,
    minWidth: 0,
    overflowX: "hidden",
    textOverflow: "ellipsis",
    marginInlineStart: space.xs,
    color: theme.textBody,
  },
  /** The message as sent, boxed apart from the agent's own words. */
  body: {
    minWidth: 0,
    maxWidth: sizes.stepWidth,
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
    backgroundColor: theme.surface,
  },
});
