/** `SentStep`: a message this session's agent sent to another session, as a foldable step. */
import * as stylex from "@stylexjs/stylex";
import type { TimelineItem } from "../../protocol/ws-ui.ts";
import { Disclosure } from "../controls/disclosure.tsx";
import { AssistantMessage } from "../mdx-renderer.tsx";
import { styled } from "../style/styled.ts";
import { fontWeight, radius, space, theme } from "../style/theme.stylex.ts";
import { messageRecipient } from "../turns.ts";

/**
 * One `send_message` the agent made: "Messaged @reviewer" for another agent, or "Answered @user
 * in @host's chat" for the user in another session. The text opens under the line. `userName` is
 * the user's name without the `@`; `you` shows as is.
 */
export function SentStep({
  item,
  userName,
}: {
  item: Extract<TimelineItem, { kind: "agent_message" }>;
  userName: string;
}) {
  const recipient = messageRecipient(item.from);
  const target = recipient && <span {...stylex.props(styles.target)}>{recipient.name}</span>;
  const summary =
    recipient?.kind === "chat" ? (
      <span {...stylex.props(styles.summary)}>
        <span {...stylex.props(styles.verb)}>Answered</span>
        {userName === "you" ? "you" : `@${userName}`} in
        <span>{target}'s chat</span>
      </span>
    ) : recipient ? (
      <span {...stylex.props(styles.summary)}>
        <span {...stylex.props(styles.verb)}>Messaged</span>
        {target}
      </span>
    ) : (
      <span {...stylex.props(styles.verb)}>Sent a message</span>
    );
  return (
    <div data-item-id={item.id} {...styled("sent-step", styles.step)}>
      <Disclosure summary={summary}>
        <div data-quote-source="reply" {...stylex.props(styles.body)}>
          <AssistantMessage text={item.text} blocks={item.blocks} isStreaming={false} />
        </div>
      </Disclosure>
    </div>
  );
}

const styles = stylex.create({
  step: {
    minWidth: 0,
  },
  summary: {
    display: "inline-flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: space.xs,
    minWidth: 0,
  },
  verb: {
    color: theme.textBody,
    fontWeight: fontWeight.medium,
  },
  target: {
    color: theme.textBody,
  },
  /** The message as sent, boxed apart from the agent's own words. */
  body: {
    minWidth: 0,
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
    backgroundColor: theme.surface,
  },
});
