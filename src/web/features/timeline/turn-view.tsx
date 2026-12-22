/** One turn of the timeline: the prompt bubble, the work steps, the reply, and messages from linked sessions. */

import * as stylex from "@stylexjs/stylex";
import { type ComponentProps, memo, type ReactNode, useCallback, useMemo } from "react";
import type { PromptReference, TimelineItem } from "../../../protocol/ws-ui.ts";
import {
  agentMessageRole,
  quoteAuthorLabel,
  type Turn,
  turnDurationMs,
} from "../../../shared/turns.ts";
import { AppIcon, type AppIconName } from "../../base/controls/app-icon.tsx";
import { looks } from "../../base/controls/looks.ts";
import { focus } from "../../base/style/focus.ts";
import { styled } from "../../base/style/styled.ts";
import {
  duration,
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
} from "../../base/style/theme.stylex.ts";
import { attachmentUrl } from "../../data/attachments.ts";
import { FileViewerContext, useFileViewer } from "../../data/files/file-viewer-context.tsx";
import { usePromptReferences } from "../../data/prompt-references.ts";
import { ReferenceChips } from "../../ui/components/reference-chips.tsx";
import { Markdown } from "../../ui/prose/markdown-renderer.tsx";
import { MessageMeta, messageMetaHost } from "./message-meta.tsx";
import { MessageStep } from "./message-step.tsx";
import { Notice } from "./notice.tsx";
import { TurnSteps } from "./turn-steps.tsx";

const steerMarks: Record<
  "pending" | "delivered" | "dropped",
  { icon: AppIconName; label: string; title: string }
> = {
  pending: {
    icon: "pending",
    label: "Steering…",
    title: "Buffered by the agent; waiting for the next step",
  },
  delivered: {
    icon: "steer",
    label: "Steered",
    title: "Sent into the running turn",
  },
  dropped: {
    icon: "failed",
    label: "Not delivered",
    title: "Dropped when the turn stopped before the agent read it",
  },
};

/** Scope file links, `<Excerpt>`, `<Diagram>`, and `artifact:<id>` inside a guest message to the guest's session. */
function ScopedFileViewer({ sessionId, children }: { sessionId: string; children: ReactNode }) {
  const parent = useFileViewer();
  const value = useMemo(() => {
    if (!parent) return null;
    return {
      sessionId,
      openFile: (...[target, options]: Parameters<typeof parent.openFile>) =>
        parent.openFile({ ...target, sessionId }, options),
    };
  }, [parent, sessionId]);
  return <FileViewerContext value={value}>{children}</FileViewerContext>;
}

/**
 * Style leading `@name` mentions inside a user bubble addressed to linked sessions. A mention of
 * a session still linked opens it; one no longer linked stays plain.
 */
function renderPromptText(
  text: string,
  toGuests: string[] | undefined,
  memberSessionIds: Map<string, string>,
  onOpenSession: (sessionId: string) => void,
): ReactNode {
  if (!toGuests?.length) return text;
  const known = new Set(toGuests);
  const parts: ReactNode[] = [];
  let pos = 0;
  let matchedAny = false;
  while (pos < text.length) {
    const wsMatch = /^\s+/.exec(text.slice(pos));
    if (wsMatch) {
      parts.push(wsMatch[0]);
      pos += wsMatch[0].length;
    }
    if (text[pos] !== "@") break;
    const end = text.slice(pos).search(/\s/);
    const tokenEnd = end < 0 ? text.length : pos + end;
    const candidate = text.slice(pos + 1, tokenEnd);
    if (!known.has(candidate)) break;
    matchedAny = true;
    const guestId = memberSessionIds.get(candidate);
    parts.push(
      guestId ? (
        <button
          key={`${pos}-${candidate}`}
          type="button"
          onClick={() => onOpenSession(guestId)}
          title={`Open @${candidate}'s session`}
          {...stylex.props(styles.guestMention, styles.guestMentionLink, focus.ring)}
        >
          @{candidate}
        </button>
      ) : (
        <span key={`${pos}-${candidate}`} {...stylex.props(styles.guestMention)}>
          @{candidate}
        </span>
      ),
    );
    pos = tokenEnd;
  }
  if (!matchedAny) return text;
  if (pos < text.length) parts.push(text.slice(pos));
  return parts;
}

type AgentMessage = Extract<TimelineItem, { kind: "agent_message" }>;

/** The quote of a whole message, crediting its sender's session; this session's when it has none. */
function wholeReplyQuote(item: AgentMessage, sessionId: string): PromptReference {
  return {
    kind: "quote",
    text: item.text,
    itemId: item.id,
    source: "reply",
    author: quoteAuthorLabel(item.from),
    fromSessionId: item.from?.sessionId ?? sessionId,
    wholeReply: true,
  };
}

/**
 * A message from another session's agent: a folded step like the ones this agent sends, its files
 * and diagrams scoped to the sender's session.
 */
function ReceivedMessage({
  sessionId,
  item,
  userName,
  footer,
  defaultExpanded,
  isStreaming,
}: {
  sessionId: string;
  item: AgentMessage;
  userName: string;
  footer: ComponentProps<typeof MessageStep>["footer"];
  defaultExpanded?: boolean;
  isStreaming?: boolean;
}) {
  const from = item.from;
  const body = <Markdown text={item.text} blocks={item.blocks} isStreaming={isStreaming} />;
  return (
    <MessageStep
      item={item}
      direction="received"
      userName={userName}
      defaultExpanded={defaultExpanded}
      footer={footer}
    >
      {from && from.sessionId !== sessionId ? (
        <ScopedFileViewer sessionId={from.sessionId}>{body}</ScopedFileViewer>
      ) : (
        body
      )}
    </MessageStep>
  );
}

/** A message from another session's agent that woke this one. `canQuote` offers Quote. */
function TeamMessage({
  sessionId,
  item,
  userName,
  canQuote,
}: {
  sessionId: string;
  item: AgentMessage;
  userName: string;
  canQuote: boolean;
}) {
  const promptRefs = usePromptReferences();
  const quote = useCallback(
    () => promptRefs?.attachReference(wholeReplyQuote(item, sessionId)),
    [promptRefs, item, sessionId],
  );
  return (
    <article
      aria-label={item.from ? `Message from ${item.from.name}` : "Message"}
      {...styled("incoming-message", messageMetaHost, styles.agentReply)}
    >
      <ReceivedMessage
        sessionId={sessionId}
        item={item}
        userName={userName}
        footer={
          <MessageMeta
            ts={item.timestamp}
            text={item.text}
            align="start"
            onQuote={canQuote ? quote : undefined}
          />
        }
      />
    </article>
  );
}

/** One turn: the prompt, the agent's steps and reply, and its notices. */
export const TurnView = memo(function TurnView({
  sessionId,
  turn,
  isFirst,
  nextPrompt,
  rewindHasGuestMessages,
  isBusy,
  hasMembers,
  memberSessionIds,
  userName,
  onRewind,
  onEditPrompt,
  onOpenSession,
}: {
  sessionId: string;
  turn: Turn;
  isFirst: boolean;
  /** The prompt that starts the next turn; when the agent can fork before it, this reply offers Rewind. */
  nextPrompt: Turn["userMessage"];
  rewindHasGuestMessages: boolean;
  isBusy: boolean;
  hasMembers: boolean;
  /** Session ids of the linked sessions by name, so `@name` in a prompt opens that session. */
  memberSessionIds: Map<string, string>;
  userName: string;
  onRewind: (itemId: string) => void;
  onEditPrompt: (prompt: NonNullable<Turn["userMessage"]>) => void;
  onOpenSession: (sessionId: string) => void;
}) {
  const promptRefs = usePromptReferences();
  const showSteps = turn.steps.length > 0 || turn.isActive;
  const prompt = turn.userMessage;
  const finalMsg = turn.finalMessage;
  const isForeignReply = Boolean(finalMsg && agentMessageRole(finalMsg, sessionId) === "note");
  const replyAuthor = finalMsg ? quoteAuthorLabel(finalMsg.from) : undefined;
  const replyFromSessionId = finalMsg?.from?.sessionId ?? sessionId;
  const handleQuoteReply = useCallback(() => {
    if (!finalMsg || !promptRefs?.canAttach) return;
    promptRefs.attachReference(wholeReplyQuote(finalMsg, sessionId));
  }, [finalMsg, promptRefs, sessionId]);
  const canQuote = hasMembers && Boolean(promptRefs?.canAttach);

  const incoming = turn.incoming && (
    <TeamMessage
      sessionId={sessionId}
      item={turn.incoming}
      userName={userName}
      canQuote={canQuote}
    />
  );
  const replyMeta = finalMsg && !turn.isActive && (
    <MessageMeta
      ts={finalMsg.timestamp}
      text={finalMsg.text}
      align="start"
      durationMs={isForeignReply ? undefined : turnDurationMs(turn)}
      onQuote={canQuote ? handleQuoteReply : undefined}
      rewind={
        !isForeignReply && nextPrompt?.rewindable
          ? {
              disabled: isBusy,
              hasGuestMessages: rewindHasGuestMessages,
              onRewind: () => onRewind(nextPrompt.id),
            }
          : undefined
      }
    />
  );
  // Another agent's message to the user opens under a "From @name" line, like messages between agents.
  const reply = finalMsg && (
    <div
      data-item-id={finalMsg.id}
      data-quote-source="reply"
      data-from-author={replyAuthor}
      data-from-session-id={replyFromSessionId}
      {...styled("agent-reply", messageMetaHost, styles.agentReply)}
    >
      {isForeignReply ? (
        <ReceivedMessage
          sessionId={sessionId}
          item={finalMsg}
          userName={userName}
          defaultExpanded
          isStreaming={turn.isActive}
          footer={replyMeta}
        />
      ) : (
        <>
          <Markdown text={finalMsg.text} blocks={finalMsg.blocks} isStreaming={turn.isActive} />
          {replyMeta}
        </>
      )}
    </div>
  );
  const command = prompt?.command ? /^\/\S+/.exec(prompt.text)?.[0] : undefined;
  const promptContent = prompt && (
    <>
      {prompt.references && prompt.references.length > 0 && (
        <ReferenceChips references={prompt.references} inBubble />
      )}
      {prompt.attachments && prompt.attachments.length > 0 && (
        <div {...styled("user-attachments", styles.userAttachments)}>
          {prompt.attachments.map((att) =>
            att.mimeType.startsWith("image/") ? (
              <a
                key={att.id}
                href={attachmentUrl(sessionId, att.id)}
                target="_blank"
                rel="noreferrer"
                title={att.name}
                {...stylex.props(styles.attachmentImgLink)}
              >
                <img
                  src={attachmentUrl(sessionId, att.id)}
                  alt={att.name}
                  {...stylex.props(styles.attachmentImg)}
                />
              </a>
            ) : (
              <a
                key={att.id}
                href={attachmentUrl(sessionId, att.id)}
                target="_blank"
                rel="noreferrer"
                title={att.name}
                {...stylex.props(styles.attachmentChip)}
              >
                <AppIcon name="page" size={14} />
                <span {...stylex.props(looks.truncate)}>{att.name}</span>
              </a>
            ),
          )}
        </div>
      )}
      {prompt.text && (
        <div>
          {command ? (
            <>
              <code {...styled("prompt-command", styles.promptCommand)}>{command}</code>
              {prompt.text.slice(command.length)}
            </>
          ) : (
            renderPromptText(prompt.text, prompt.toGuests, memberSessionIds, onOpenSession)
          )}
        </div>
      )}
    </>
  );
  const canEdit = Boolean(prompt?.rewindable && !prompt.toGuests?.length && !prompt.fromSession);
  const ownReply = !isForeignReply && reply;
  const ownContent = (
    <>
      {incoming}
      {showSteps && (
        <div {...styled("agent-steps", styles.agentSteps)}>
          <TurnSteps turn={turn} userName={userName} />
        </div>
      )}
      {ownReply}
    </>
  );

  return (
    <section
      data-turn-id={turn.id}
      {...styled(
        "turn",
        styles.turn,
        !turn.isActive && styles.turnSettled,
        !isFirst && (prompt ? styles.turnDivided : turn.incoming && styles.turnContinued),
      )}
    >
      {prompt && (
        <article
          aria-label="Your message"
          data-item-id={prompt.id}
          data-quote-source="prompt"
          {...styled("user-message", messageMetaHost, styles.userMessage)}
        >
          <div {...stylex.props(styles.userRow)}>
            {prompt.steered && (
              <span
                title={steerMarks[prompt.steered].title}
                data-steer-status={prompt.steered}
                {...styled("steered-mark", styles.steeredMark)}
              >
                <AppIcon name={steerMarks[prompt.steered].icon} size={12} />
                {steerMarks[prompt.steered].label}
              </span>
            )}
            <div
              {...stylex.props(
                styles.userBubble,
                prompt.steered === "dropped" && styles.userBubbleDropped,
              )}
            >
              {promptContent}
            </div>
          </div>
          {prompt.steerNote && (
            <p title="The agent's note on this message" {...styled("steer-note", styles.steerNote)}>
              {prompt.steerNote}
            </p>
          )}
          <MessageMeta
            ts={prompt.timestamp}
            text={prompt.text}
            align="end"
            onEdit={canEdit ? () => onEditPrompt(prompt) : undefined}
          />
        </article>
      )}

      {turn.background && (
        <p
          title="The agent continued without a prompt, for example after a background command finished"
          {...styled("background-label", styles.backgroundLabel)}
        >
          <AppIcon name="clock" />
          Background activity
        </p>
      )}

      {ownContent}

      {isForeignReply && reply}

      {turn.notices.map((notice) => (
        <Notice key={notice.id} notice={notice} />
      ))}
    </section>
  );
});
const styles = stylex.create({
  turn: {
    display: "flex",
    flexDirection: "column",
    alignItems: "stretch",
    gap: space.md,
    minWidth: 0,
  },
  /** `contentVisibility` clips paint to the turn's box; the margin keeps focus rings at its edges whole. */
  turnSettled: {
    contentVisibility: "auto",
    containIntrinsicSize: "auto 200px",
    overflowClipMargin: space.sm,
  },
  /** Space above each new prompt, added to the previous reply's hover row, so the user can find where a request starts. */
  turnDivided: {
    paddingTop: space.sm,
  },
  /** A turn another agent's message starts continues the exchange before it, so it sits closer. */
  turnContinued: {
    marginTop: `calc(-1 * ${space.sm})`,
  },
  /** The prompt and, under it, its hover row, both ending at the frame's right edge, in line with the composer. */
  userMessage: {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    maxWidth: "100%",
  },
  userRow: {
    display: "flex",
    alignItems: "flex-end",
    justifyContent: "flex-end",
    gap: space.sm,
  },
  /** The work trace spans the frame: its summary lines keep to the text column, its tool cards box out. */
  agentSteps: {
    minWidth: 0,
  },
  /** The final reply and, under it, its hover row. */
  agentReply: {
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
  },

  /** Leading `@guest` mention: accent text on a soft tint, sized with the prompt text. */
  /** A linked guest's mention opens its session; the tint deepens on hover. */
  guestMentionLink: {
    paddingBlock: 0,
    borderWidth: 0,
    fontFamily: "inherit",
    fontSize: "inherit",
    lineHeight: "inherit",
    backgroundColor: { default: theme.accentSurface, ":hover": theme.accentBorder },
    cursor: "pointer",
    transitionProperty: "background-color",
    transitionDuration: duration.fast,
  },
  /** A sent prompt's leading slash command: mono on the accent surface, like a mention. */
  promptCommand: {
    paddingInline: space.xs,
    borderRadius: radius.sm,
    backgroundColor: theme.accentSurface,
    color: theme.accentStrong,
    fontFamily: theme.mono,
    fontSize: fontSize.sm,
  },
  guestMention: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xxs,
    verticalAlign: "bottom",
    paddingInline: space.xxs,
    borderRadius: radius.sm,
    backgroundColor: theme.accentSurface,
    color: theme.accentStrong,
    fontWeight: fontWeight.medium,
  },
  /** Marks a message sent into a running turn; text and icon, not color, carry it. */
  steeredMark: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xxs,
    flexShrink: 0,
    paddingBottom: space.sm,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
  },
  /** Heads a turn the agent started on its own: no prompt opens it. */
  backgroundLabel: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    marginBlock: 0,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
  },
  /** The agent's note on a steered message, quiet under its bubble. */
  steerNote: {
    alignSelf: "flex-end",
    maxWidth: `min(85%, ${sizes.textWidth})`,
    marginBlock: 0,
    paddingTop: space.xs,
    paddingInline: space.md,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
    overflowWrap: "break-word",
  },
  /** A neutral bubble: position, not color, tells it apart from agent output. */
  userBubble: {
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
    minWidth: 0,
    maxWidth: `min(85%, ${sizes.textWidth})`,
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderRadius: radius.lg,
    borderEndEndRadius: radius.sm,
    backgroundColor: theme.surfaceRaised,
    color: theme.text,
    fontSize: fontSize.reading,
    lineHeight: lineHeight.normal,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  },
  userBubbleDropped: {
    color: theme.textMuted,
    opacity: 0.65,
  },
  userAttachments: {
    display: "flex",
    flexWrap: "wrap",
    gap: space.xs,
  },
  attachmentImgLink: {
    display: "block",
    borderRadius: radius.md,
    overflow: "hidden",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
  },
  attachmentImg: {
    display: "block",
    maxWidth: 200,
    maxHeight: 160,
    objectFit: "cover",
  },
  attachmentChip: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    maxWidth: 240,
    paddingBlock: space.xxs,
    paddingInline: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    backgroundColor: theme.surface,
    color: { default: theme.textBody, ":hover": theme.text },
    fontSize: fontSize.xs,
    textDecoration: "none",
  },
});
