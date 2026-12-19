/**
 * The line at the top of the timeline when `/clear` has set conversations aside, and the switcher
 * it opens: every conversation of the session, the current one first, to read, resume, or delete.
 * While an earlier one is read, the line names it; picking Current in the switcher goes back.
 */

import * as stylex from "@stylexjs/stylex";
import { useEffect, useRef, useState } from "react";
import type {
  EarlierConversation,
  EarlierConversations,
  TimelineItem,
} from "../../protocol/ws-ui.ts";
import { formatBytes } from "../components/file-view.tsx";
import { AppIcon } from "../controls/app-icon.tsx";
import { ConfirmPopover, type ConfirmRequest } from "../controls/confirm-popover.tsx";
import { looks } from "../controls/looks.ts";
import { Popover } from "../controls/popover.tsx";
import { costLabel } from "../cost-label.ts";
import { formatStart } from "../start-time.ts";
import { focus } from "../style/focus.ts";
import { styled } from "../style/styled.ts";
import { fontSize, lineHeight, radius, space, theme, when } from "../style/theme.stylex.ts";

/** A list row, whose hover shows its Resume and Delete buttons. */
const rowHost = stylex.defaultMarker();

export interface ConversationSwitcherProps {
  sessionId: string;
  /** The current conversation's timeline, for its row. */
  items: readonly TimelineItem[];
  earlier: EarlierConversations;
  /** The earlier conversation shown in place of the current one, if any. */
  reading?: EarlierConversation;
  /** The agent can reopen sessions and no turn runs, so Resume is offered. */
  canResume: boolean;
  onRead: (conversation: EarlierConversation) => void;
  /** Show the current conversation again. */
  onBack: () => void;
  onResume: (conversationId: string) => void;
  /** Delete `conversationIds`, or all earlier conversations when omitted. */
  onDelete: (conversationIds?: string[]) => void;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** What a row calls an earlier conversation: the agent's title, else its first prompt. */
export function conversationLabel(conversation: EarlierConversation): string {
  return conversation.title ?? conversation.firstPrompt ?? "Untitled conversation";
}

/** Its start, prompts, and cost, as one muted line. */
export function conversationMeta(conversation: EarlierConversation): string {
  return [
    formatStart(conversation.startedAt),
    plural(conversation.prompts, "prompt", "prompts"),
    conversation.cost ? costLabel(conversation.cost) : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The current conversation's row: its first prompt that is not a slash command, else "New". */
function currentRow(items: readonly TimelineItem[]): { label: string; meta: string } {
  const prompts = items.flatMap((item) =>
    item.kind === "user_message" && item.text.trim() ? [item] : [],
  );
  const first = prompts.find((p) => !p.text.trimStart().startsWith("/")) ?? prompts[0];
  if (!first) return { label: "New conversation", meta: "No prompts yet" };
  return {
    label: first.text.trim(),
    meta: `${formatStart(first.timestamp)} · ${plural(prompts.length, "prompt", "prompts")}`,
  };
}

/** The session's earlier conversations, newest first; throws when the server refuses. */
async function fetchEarlierConversations(sessionId: string): Promise<EarlierConversation[]> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/conversations`, {
    headers: { "X-Botdepot-UI": "1" },
  });
  if (!res.ok) throw new Error(`Could not list earlier conversations (${res.status})`);
  return (await res.json()) as EarlierConversation[];
}

export function ConversationSwitcher({
  sessionId,
  items,
  earlier,
  reading,
  canResume,
  onRead,
  onBack,
  onResume,
  onDelete,
}: ConversationSwitcherProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [list, setList] = useState<EarlierConversation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const close = () => setOpen(false);

  // Kept while the switcher is closed, so it opens at once; a new count or size reloads it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new count or size means the list changed.
  useEffect(() => {
    let live = true;
    fetchEarlierConversations(sessionId).then(
      (next) => {
        if (!live) return;
        setList(next);
        setError(null);
      },
      (err: unknown) => live && setError(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      live = false;
    };
  }, [sessionId, earlier.count, earlier.bytes]);
  // Asked from the switcher, which closes, so the question hangs from the line.
  const askDeleteOthers = () => {
    close();
    if (!triggerRef.current) return;
    setConfirm({
      key: "delete-others",
      anchor: triggerRef.current,
      title: `Delete ${plural(earlier.count, "conversation", "conversations")}?`,
      body: `Everything except the current conversation is deleted, with the diagrams and attachments only those use, freeing ${formatBytes(earlier.bytes)}. Your prompt history stays. This cannot be undone.`,
      confirmLabel: "Delete",
      onConfirm: () => onDelete(),
    });
  };

  return (
    <div data-ui-spot="earlier-conversations" {...styled("conversation-line", styles.line)}>
      <AppIcon name="clock" />
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((o) => !o)}
        {...stylex.props(styles.trigger, focus.ring)}
      >
        {reading ? (
          <>
            Reading{" "}
            <span {...stylex.props(looks.truncate, styles.readingTitle)}>
              {conversationLabel(reading)}
            </span>
          </>
        ) : (
          // The current conversation counts too.
          plural(earlier.count + 1, "conversation", "conversations")
        )}
        <AppIcon name={open ? "up" : "down"} size={12} />
      </button>
      {open && triggerRef.current && (
        <Popover
          anchor={triggerRef.current}
          onClose={close}
          ariaLabel="Conversations"
          className="conversation-switcher"
          compact
          width={420}
        >
          <SwitcherList
            list={list}
            error={error}
            items={items}
            earlier={earlier}
            reading={reading}
            canResume={canResume}
            onRead={(c) => {
              close();
              onRead(c);
            }}
            onBack={() => {
              close();
              onBack();
            }}
            onResume={(id) => {
              close();
              onResume(id);
            }}
            onDelete={onDelete}
            onDeleteOthers={askDeleteOthers}
          />
        </Popover>
      )}
      {confirm && <ConfirmPopover request={confirm} onClose={() => setConfirm(null)} />}
    </div>
  );
}

interface SwitcherListProps extends Omit<ConversationSwitcherProps, "sessionId" | "onDelete"> {
  /** The earlier conversations, or `null` while they load. */
  list: EarlierConversation[] | null;
  error: string | null;
  onDelete: (conversationIds: string[]) => void;
  /** Ask to delete every conversation but the current one. */
  onDeleteOthers: () => void;
}

function SwitcherList({
  list,
  error,
  items,
  earlier,
  reading,
  canResume,
  onRead,
  onBack,
  onResume,
  onDelete,
  onDeleteOthers,
}: SwitcherListProps) {
  const [query, setQuery] = useState("");

  const needle = query.trim().toLowerCase();
  const matches = (...texts: (string | undefined)[]) =>
    !needle || texts.some((t) => t?.toLowerCase().includes(needle));
  const current = currentRow(items);
  const shown = (list ?? []).filter((c) => matches(c.title, c.firstPrompt));

  return (
    <div {...stylex.props(styles.pane)}>
      <div {...stylex.props(styles.search)}>
        <AppIcon name="search" />
        <input
          type="text"
          aria-label="Search conversations"
          placeholder="Search conversations"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          {...stylex.props(styles.searchInput)}
        />
      </div>
      <ul {...stylex.props(styles.list)}>
        {matches(current.label) && (
          <li {...stylex.props(styles.row)}>
            <button
              type="button"
              aria-current={reading ? undefined : "true"}
              onClick={onBack}
              {...stylex.props(styles.rowMain, focus.ring)}
            >
              <span {...stylex.props(styles.mark)}>{!reading && <AppIcon name="check" />}</span>
              <span {...stylex.props(styles.rowText)}>
                <span {...stylex.props(looks.truncate, styles.rowLabel)}>{current.label}</span>
                <span {...stylex.props(looks.truncate, styles.rowMeta)}>{current.meta}</span>
              </span>
              <span {...stylex.props(styles.currentTag)}>Current</span>
            </button>
          </li>
        )}
        {matches(current.label) && shown.length > 0 && (
          <li aria-hidden="true" {...stylex.props(styles.separator)} />
        )}
        {shown.map((conversation) => {
          const label = conversationLabel(conversation);
          return (
            <li key={conversation.id} {...stylex.props(styles.row, rowHost)}>
              <button
                type="button"
                aria-current={reading?.id === conversation.id ? "true" : undefined}
                onClick={() => onRead(conversation)}
                {...stylex.props(styles.rowMain, focus.ring)}
              >
                <span {...stylex.props(styles.mark)}>
                  {reading?.id === conversation.id && <AppIcon name="check" />}
                </span>
                <span {...stylex.props(styles.rowText)}>
                  <span {...stylex.props(looks.truncate, styles.rowLabel)}>{label}</span>
                  <span {...stylex.props(looks.truncate, styles.rowMeta)}>
                    {conversationMeta(conversation)}
                  </span>
                </span>
              </button>
              <span {...stylex.props(styles.rowActions)}>
                {canResume && conversation.resumable && (
                  <button
                    type="button"
                    aria-label={`Resume ${label}`}
                    title="Resume: the agent continues this conversation"
                    onClick={() => onResume(conversation.id)}
                    {...stylex.props(styles.iconButton, focus.ring)}
                  >
                    <AppIcon name="return" />
                  </button>
                )}
                <button
                  type="button"
                  aria-label={`Delete ${label}`}
                  title="Delete this conversation"
                  onClick={() => onDelete([conversation.id])}
                  {...stylex.props(styles.iconButton, focus.ring)}
                >
                  <AppIcon name="trash" />
                </button>
              </span>
            </li>
          );
        })}
      </ul>
      {error && <p {...stylex.props(styles.note)}>{error}</p>}
      {!error && list === null && <p {...stylex.props(styles.note)}>Loading…</p>}
      {list !== null && needle && shown.length === 0 && !matches(current.label) && (
        <p {...stylex.props(styles.note)}>No matches</p>
      )}
      <div {...stylex.props(styles.footer)}>
        <span>{formatBytes(earlier.bytes)} on disk</span>
        <button
          type="button"
          onClick={onDeleteOthers}
          {...stylex.props(styles.footerAction, focus.ring)}
        >
          Delete all but current…
        </button>
      </div>
    </div>
  );
}

const styles = stylex.create({
  line: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    marginBlockEnd: space.md,
    paddingBlock: space.xs,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
  },
  trigger: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    minWidth: 0,
    paddingBlock: 0,
    paddingInline: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: { default: theme.textBody, ":hover": theme.text },
    fontFamily: "inherit",
    fontSize: "inherit",
    lineHeight: "inherit",
    cursor: "pointer",
  },
  readingTitle: {
    maxWidth: "28em",
    color: theme.text,
  },
  pane: {
    display: "flex",
    flexDirection: "column",
    maxHeight: "60dvh",
  },
  search: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    marginBlockEnd: space.xs,
    color: theme.textMuted,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    // The field has no outline of its own, so its line shows focus.
    borderBottomColor: { default: theme.border, ":focus-within": theme.accent },
  },
  searchInput: {
    flexGrow: 1,
    minWidth: 0,
    paddingBlock: space.xxs,
    paddingInline: 0,
    borderWidth: 0,
    outlineStyle: "none",
    backgroundColor: "transparent",
    color: theme.text,
    fontFamily: theme.sans,
    fontSize: fontSize.sm,
  },
  list: {
    marginBlock: 0,
    paddingBlock: 0,
    paddingInline: 0,
    listStyleType: "none",
    overflowY: "auto",
  },
  row: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    borderRadius: radius.sm,
    backgroundColor: {
      default: "transparent",
      ":hover": theme.surfaceHover,
      ":focus-within": theme.surfaceHover,
    },
  },
  rowMain: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    flexGrow: 1,
    minWidth: 0,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: "transparent",
    color: theme.text,
    fontFamily: theme.sans,
    fontSize: fontSize.sm,
    textAlign: "start",
    cursor: "pointer",
  },
  mark: {
    display: "inline-flex",
    width: space.md,
    flexShrink: 0,
    color: theme.accent,
  },
  rowText: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    minWidth: 0,
  },
  rowLabel: {
    maxWidth: "100%",
  },
  rowMeta: {
    maxWidth: "100%",
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
  currentTag: {
    flexShrink: 0,
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
  rowActions: {
    display: "flex",
    gap: space.xxs,
    paddingInlineEnd: space.xs,
    opacity: {
      default: 0,
      [stylex.when.ancestor(":hover", rowHost)]: 1,
      // Shown as soon as the row has focus, so tabbing finds them.
      [stylex.when.ancestor(":focus-within", rowHost)]: 1,
      ":focus-within": 1,
      [when.noHover]: 1,
    },
  },
  iconButton: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "26px",
    height: "26px",
    paddingBlock: 0,
    paddingInline: 0,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: { default: "transparent", ":hover": theme.surface },
    color: { default: theme.textMuted, ":hover": theme.text },
    cursor: "pointer",
  },
  separator: {
    height: "1px",
    marginBlock: space.xs,
    marginInline: space.xxs,
    backgroundColor: theme.border,
  },
  note: {
    marginBlock: 0,
    paddingBlock: space.sm,
    paddingInline: space.sm,
    color: theme.textMuted,
    fontSize: fontSize.sm,
  },
  footer: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    marginBlockStart: space.xs,
    paddingBlockStart: space.sm,
    paddingBlockEnd: space.xxs,
    paddingInline: space.sm,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: theme.border,
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
  footerAction: {
    paddingBlock: 0,
    paddingInline: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: { default: theme.textMuted, ":hover": theme.error },
    fontFamily: "inherit",
    fontSize: "inherit",
    cursor: "pointer",
  },
});
