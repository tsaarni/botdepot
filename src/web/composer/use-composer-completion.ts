/** The composer's completion menu: slash commands, `/invite` and `/part` targets, `@` mentions, and paths. */

import { type KeyboardEvent, type RefObject, useState } from "react";
import type {
  AvailableCommand,
  SessionInfo,
  SessionStatus,
  TeamMember,
} from "../../protocol/ws-ui.ts";
import { isStopped } from "../../shared/session-status.ts";
import { type Candidate, completionAction, menuKey } from "../completion/completion.ts";
import {
  type CompletionTrigger,
  findTrigger,
  triggerKey,
} from "../completion/completion-trigger.ts";
import { fuzzyMatch } from "../completion/fuzzy-match.ts";
import {
  completePath,
  completionParent,
  entryText,
  type PathEntry,
  tabCompletion,
} from "../completion/path-completion.ts";
import { useCompletionMenu } from "../completion/use-completion-menu.ts";
import { replaceText } from "../text-field-edit.ts";
import { completeCommand, matchCommands } from "./slash-commands.ts";
import { useWorkspaceEntries } from "./use-workspace-entries.ts";

/** How many guests or directory entries the menu lists; the rest show as "N more". */
const PATH_LIMIT = 50;

/** The menu tag for each command kind; the agent's own commands have none. */
const COMMAND_TAGS: Record<AvailableCommand["kind"], string | undefined> = {
  agent: undefined,
  botdepot: "BotDepot",
  skill: "Skill",
};

/**
 * Completion for the draft at `caret`. Picking a command that takes no input runs it with `onRun`;
 * every other pick edits the textarea in `inputRef` as typing would, so undo works.
 * `members` are the handles `@` completes and `/part` offers; `getSessions` lists the sessions
 * `/invite` offers, leaving out this one, ended ones, and `guests`.
 */
export function useComposerCompletion({
  sessionId,
  status,
  draft,
  caret,
  commands,
  members,
  guests,
  getSessions,
  inputRef,
  onRun,
}: {
  sessionId: string;
  status: SessionStatus;
  draft: string;
  caret: number;
  commands: AvailableCommand[];
  members: TeamMember[];
  guests: TeamMember[] | undefined;
  getSessions: (() => SessionInfo[]) | undefined;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onRun: (text: string) => void;
}) {
  const linkedGuestIds = new Set(guests?.map((g) => g.sessionId));
  const membersByHandle = new Map(members.map((m) => [m.name, m]));
  /** Start offset of an `@` mention or bare path whose popup was opened by Tab on ambiguity. */
  const [tabMenuStart, setTabMenuStart] = useState<number | null>(null);
  const trigger = findTrigger(draft, caret);
  const commandMatches = trigger?.kind === "command" ? matchCommands(commands, trigger.query) : [];
  const inviteMatches =
    trigger?.kind === "command_arg" && trigger.command === "invite"
      ? (getSessions?.() ?? []).filter((s) => {
          if (s.id === sessionId || isStopped(s.status)) return false;
          if (linkedGuestIds.has(s.id)) return false;
          const query = trigger.query.replace(/^@/, "");
          if (!query) return true;
          const haystack = `${s.name} ${s.title} ${s.agentName ?? ""} ${s.displayCwd}`;
          return fuzzyMatch(haystack, query) !== null;
        })
      : [];
  const partMatches =
    trigger?.kind === "command_arg" && trigger.command === "part"
      ? members.filter((g) => {
          const q = trigger.query.replace(/^@/, "");
          if (q === g.name) return false;
          return !q || fuzzyMatch(g.name, q) !== null;
        })
      : [];
  const pathListDir =
    trigger?.kind === "path" ? (completionParent(trigger.query) ?? "./") : undefined;
  const entries = useWorkspaceEntries(sessionId, pathListDir);
  /** Mentions and bare paths complete the same way: member handles or the listed directory. */
  const isTabTrigger = trigger?.kind === "mention" || trigger?.kind === "path";
  const entryCompletion =
    trigger?.kind === "mention"
      ? completePath(
          trigger.query,
          members.map((m) => ({ name: m.name, isDir: false })),
        )
      : trigger?.kind === "path" && pathListDir !== undefined
        ? completePath(trigger.query, entries)
        : null;
  const entriesShown = entryCompletion?.matches.slice(0, PATH_LIMIT) ?? [];
  const candidates: Candidate[] =
    trigger?.kind === "command_arg"
      ? trigger.command === "invite"
        ? inviteMatches.map((s) => ({
            key: s.id,
            label: `@${s.name}`,
            detail: [s.agentName, s.displayCwd].filter(Boolean).join(" · "),
            agent: s.agentName ?? s.command,
          }))
        : partMatches.map((g) => ({
            key: g.sessionId,
            label: `@${g.name}`,
            detail: g.agentName ?? "",
            agent: g.agentName ?? "",
          }))
      : trigger?.kind === "mention"
        ? entriesShown.map((entry) => {
            const agentName = membersByHandle.get(entry.name)?.agentName ?? "";
            return {
              key: entry.name,
              label: `@${entry.name}`,
              matched: fuzzyMatch(entry.name, trigger.query)?.positions.map((p) => p + 1),
              detail: agentName,
              agent: agentName,
            };
          })
        : trigger?.kind === "path"
          ? entriesShown.map((entry) => ({
              key: entry.name,
              label: entryText(entry),
              matched: fuzzyMatch(entry.name, entryCompletion?.partial ?? "")?.positions,
              icon: entry.isDir ? ("folder" as const) : ("file" as const),
            }))
          : commandMatches.map((command) => ({
              key: command.name,
              label: `/${command.name}`,
              hint: command.inputHint,
              detail: command.description,
              tag: COMMAND_TAGS[command.kind],
            }));
  /**
   * Tab completes a word without `/` only when a name starts with it, so after other prose Tab
   * still moves focus.
   */
  const tabTakes =
    trigger?.kind === "path" && !trigger.query.includes("/")
      ? (entryCompletion?.prefixed.length ?? 0) > 0
      : candidates.length > 0;
  // Mentions and bare paths start with no row active, so Tab completes like a shell.
  const menu = useCompletionMenu(
    triggerKey(trigger),
    candidates.length,
    isTabTrigger ? -1 : 0,
    true,
  );
  const showMenu = menu.open && (!isTabTrigger || tabMenuStart === trigger?.start);

  /** Replace the draft's `[start, end)` as typing would, keeping undo. */
  function replaceDraft(start: number, end: number, insert: string) {
    const el = inputRef.current;
    if (el) replaceText(el, start, end, insert);
  }

  /** Fill in `/name ` so the user can type its input. */
  function completeCommandAt(command: AvailableCommand) {
    replaceDraft(0, draft.length, completeCommand(command));
  }

  /** Run a command that takes no input; complete one that does. */
  function pickCommand(command: AvailableCommand) {
    if (command.inputHint || status === "connecting") completeCommandAt(command);
    else onRun(`/${command.name}`);
  }

  /**
   * Complete the `@` mention or bare path at `t` with `entry` in full, or with Tab's prefix rule
   * when omitted. A guest or file ends the completion with a space; a directory keeps it open.
   */
  function completeEntry(t: CompletionTrigger, entry?: PathEntry): boolean {
    if (!entryCompletion) return false;
    const result = entry
      ? { text: `${entryCompletion.parent}${entryText(entry)}`, entry }
      : tabCompletion(entryCompletion);
    if (!result) return false;
    const done = result.entry && !result.entry.isDir ? " " : "";
    const replaceStart = t.kind === "mention" ? t.start + 1 : t.start;
    replaceDraft(replaceStart, t.end, `${result.text}${done}`);
    if (done) setTabMenuStart(null);
    return true;
  }

  function completeCommandArg(
    t: Extract<CompletionTrigger, { kind: "command_arg" }>,
    index: number,
  ) {
    if (t.command === "invite") {
      const target = inviteMatches[index];
      if (target) replaceDraft(t.start, t.end, `@${target.name} `);
      return;
    }
    const target = partMatches[index];
    if (target) replaceDraft(t.start, t.end, `@${target.name} `);
  }

  function pick(index: number) {
    if (!trigger) return;
    if (isTabTrigger) completeEntry(trigger, entriesShown[index]);
    else if (trigger.kind === "command_arg") completeCommandArg(trigger, index);
    else pickCommand(commandMatches[index]);
  }

  function onMenuKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (!trigger) return false;
    const action = completionAction(menuKey(e));
    const chosen = menu.active >= 0 ? menu.active : undefined;
    switch (action) {
      case "next":
        menu.move(1);
        break;
      case "previous":
        menu.move(-1);
        break;
      case "complete":
        if (isTabTrigger) {
          completeEntry(
            trigger,
            chosen !== undefined
              ? entriesShown[chosen]
              : entriesShown.length === 1
                ? entriesShown[0]
                : undefined,
          );
        } else if (trigger.kind === "command_arg") {
          completeCommandArg(trigger, chosen ?? 0);
        } else {
          completeCommandAt(commandMatches[chosen ?? 0]);
        }
        break;
      case "accept":
        if (chosen === undefined) return false;
        pick(chosen);
        break;
      case "dismiss":
        e.stopPropagation();
        setTabMenuStart(null);
        menu.dismiss();
        break;
      default:
        return false;
    }
    e.preventDefault();
    return true;
  }

  const menuLabel =
    trigger?.kind === "mention"
      ? "Guests"
      : trigger?.kind === "path"
        ? "Files"
        : trigger?.kind === "command_arg"
          ? trigger.command === "invite"
            ? "Invite session"
            : "Part from chat"
          : "Commands";

  /** Handle a key in the textarea for the menu or Tab completion; false leaves it to the caller. */
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (showMenu && onMenuKeyDown(e)) return true;
    if (
      isTabTrigger &&
      trigger &&
      !showMenu &&
      completionAction(menuKey(e)) === "complete" &&
      tabTakes
    ) {
      e.preventDefault();
      const completed =
        entriesShown.length === 1
          ? completeEntry(trigger, entriesShown[0])
          : completeEntry(trigger);
      if (!completed) {
        // Reopen a menu closed by Esc, history recall, or a restored draft.
        menu.dismiss(null);
        setTabMenuStart(trigger.start);
      }
      return true;
    }
    return false;
  }

  /** Note a typed change: a Tab-opened menu closes once the caret leaves its word. */
  function draftChanged(value: string, nextCaret: number) {
    if (tabMenuStart === null) return;
    const next = findTrigger(value, nextCaret);
    const nextIsTab = next?.kind === "mention" || next?.kind === "path";
    if (!nextIsTab || next.start !== tabMenuStart) setTabMenuStart(null);
  }

  /** Keep the menu closed for `text` set as a whole, as a recalled history entry is. */
  function suppressFor(text: string) {
    menu.dismiss(triggerKey(findTrigger(text, text.length)));
  }

  return {
    showMenu,
    menuLabel,
    /** The keys the menu's heading names. */
    menuKeys: isTabTrigger
      ? "Tab complete · Enter insert · Esc close"
      : "Tab complete · Enter run · Esc close",
    candidates,
    /** How many matches the menu leaves out. */
    more: (entryCompletion?.matches.length ?? 0) - entriesShown.length,
    menu,
    pick,
    onKeyDown,
    draftChanged,
    suppressFor,
  };
}
