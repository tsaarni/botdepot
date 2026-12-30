/** `SearchPanel`, a list over the page that finds text in every conversation, those of the open session first. */
import * as stylex from "@stylexjs/stylex";
import { Fragment, type KeyboardEvent, useRef, useState } from "react";
import User from "~icons/lucide/user";
import type { SearchGroup, SearchHit, SearchKind } from "../../../protocol/rest-api.ts";
import { formatStart, plural } from "../../base/format.ts";
import { wrapStep } from "../../base/keys.ts";
import {
  fontSize,
  fontWeight,
  radius,
  sizes,
  space,
  theme,
} from "../../base/style/theme.stylex.ts";
import { conversationLabel } from "../../data/conversations.ts";
import { AppIcon } from "../../ui/app-icon.tsx";
import { Icon } from "../../ui/icon.tsx";
import { KeyHints } from "../../ui/key-hints.tsx";
import { ListDialog } from "../../ui/list-dialog.tsx";
import { TextInput } from "../../ui/text-input.tsx";
import { matchedText, matchRuns } from "./search-match.ts";
import { useSearch } from "./use-search.ts";

const kindLabels: Record<SearchKind, string> = {
  prompt: "Prompt",
  reply: "Reply",
  command: "Command",
  file: "Edited file",
};

export interface SearchPanelProps {
  /** The open session, whose results come first. */
  sessionId?: string;
  /** Show `hit`, one of `group`. `text` is what matched in it. */
  onOpenHit: (group: SearchGroup, hit: SearchHit, text: string) => void;
  onClose: () => void;
}

export function SearchPanel({ sessionId, onOpenHit, onClose }: SearchPanelProps) {
  const [query, setQuery] = useState("");
  const [picked, setActive] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const text = query.trim();
  const found = useSearch(text);
  const isDone = found.query === text;
  const isHere = (group: SearchGroup) => group.sessionId === sessionId;
  const groups = [...found.groups.filter(isHere), ...found.groups.filter((g) => !isHere(g))];
  const rows = groups.flatMap((group) => group.hits.map((hit) => ({ group, hit })));
  const active = Math.min(picked, rows.length - 1);
  const total = groups.reduce((sum, group) => sum + group.total, 0);

  function open({ group, hit }: { group: SearchGroup; hit: SearchHit }) {
    onClose();
    onOpenHit(group, hit, matchedText(hit.snippet, found.query));
  }

  function onKeyDown(ev: KeyboardEvent) {
    if (!(ev.target instanceof HTMLInputElement) || ev.nativeEvent.isComposing) return;
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      if (rows.length === 0) return;
      const next = wrapStep(active, rows.length, ev.key === "ArrowDown" ? 1 : -1);
      setActive(next);
      dialogRef.current
        ?.querySelector(`[data-row="${next}"]`)
        ?.scrollIntoView({ block: "nearest" });
    } else if (ev.key === "Enter") {
      // While a search runs, the rows are still those of the text before.
      if (isDone && rows[active]) open(rows[active]);
    } else return;
    ev.preventDefault();
  }

  let row = -1;
  return (
    <ListDialog
      label="Search conversations"
      dialogRef={dialogRef}
      onKeyDown={onKeyDown}
      onClose={onClose}
      field={
        <TextInput
          label="Search conversations"
          placeholder="Search prompts, replies, commands, and files"
          value={query}
          onChange={(value) => {
            setQuery(value);
            setActive(0);
          }}
        />
      }
      footer={
        <>
          <span role="status" {...stylex.props(styles.count)}>
            {text && (isDone ? plural(total, "result", "results") : "Searching…")}
          </span>
          <KeyHints hints={[["Enter", "show in conversation"]]} />
        </>
      }
    >
      {groups.map((group) => (
        <Fragment key={`${group.sessionId} ${group.earlier?.id}`}>
          <div {...stylex.props(styles.group)}>{groupLabel(group, isHere(group))}</div>
          {group.hits.map((hit) => {
            row += 1;
            const index = row;
            return (
              <button
                key={`${hit.itemId} ${hit.kind} ${hit.snippet}`}
                type="button"
                data-row={index}
                onMouseMove={() => setActive(index)}
                onClick={() => open({ group, hit })}
                {...stylex.props(styles.row, index === active && styles.rowActive)}
              >
                <span title={kindLabels[hit.kind]} {...stylex.props(styles.icon)}>
                  <KindIcon kind={hit.kind} />
                </span>
                <span
                  {...stylex.props(
                    styles.text,
                    (hit.kind === "command" || hit.kind === "file") && styles.mono,
                  )}
                >
                  {matchRuns(hit.snippet, found.query).map((run) => (
                    <span key={run.start} {...stylex.props(run.matched && styles.match)}>
                      {run.text}
                    </span>
                  ))}
                </span>
                <span {...stylex.props(styles.time)}>{formatStart(hit.timestamp)}</span>
              </button>
            );
          })}
        </Fragment>
      ))}
      {total === 0 && (!text || isDone) && (
        <div {...stylex.props(styles.note)}>
          {found.failed
            ? "The search failed. Change the text to try again."
            : text
              ? "Nothing found."
              : "Searches every session, with folded steps and conversations from before /clear."}
        </div>
      )}
    </ListDialog>
  );
}

function KindIcon({ kind }: { kind: SearchKind }) {
  if (kind === "prompt") return <Icon icon={User} size={16} />;
  const name = kind === "reply" ? "bot" : kind === "command" ? "terminal" : "edit";
  return <AppIcon name={name} size={16} />;
}

function groupLabel({ sessionTitle, earlier, hits, total }: SearchGroup, isHere: boolean): string {
  const name = [
    isHere ? (earlier ? undefined : "This conversation") : sessionTitle,
    earlier && `Before /clear: ${conversationLabel(earlier)}`,
  ];
  if (total > hits.length) name.push(`${hits.length} of ${total}`);
  return name.filter(Boolean).join(" · ");
}

const styles = stylex.create({
  group: {
    paddingTop: space.md,
    paddingBottom: space.xs,
    paddingInline: space.sm,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  row: {
    display: "flex",
    alignItems: "flex-start",
    gap: space.sm,
    width: "100%",
    minHeight: sizes.control,
    padding: space.sm,
    borderWidth: 0,
    borderRadius: radius.md,
    backgroundColor: "transparent",
    color: theme.textMuted,
    fontFamily: theme.sans,
    fontSize: fontSize.sm,
    textAlign: "start",
    cursor: "pointer",
  },
  rowActive: { backgroundColor: theme.accentSurface },
  icon: { display: "inline-flex", flexShrink: 0 },
  text: {
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
    display: "-webkit-box",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: 2,
    overflowWrap: "anywhere",
    color: theme.textBody,
  },
  mono: { fontFamily: theme.mono },
  match: { color: theme.accentStrong, fontWeight: fontWeight.semibold },
  time: { flexShrink: 0, fontSize: fontSize.xs, whiteSpace: "nowrap" },
  note: { padding: space.lg, color: theme.textMuted, fontSize: fontSize.sm },
  count: { paddingInline: space.sm, color: theme.textMuted, fontSize: fontSize.xs },
});
