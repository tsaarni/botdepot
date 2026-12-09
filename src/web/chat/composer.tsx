/** Seamless prompt composer integrated into the chat panel with auto-grow, slash commands, and the model, mode, and session settings pickers. */
import * as stylex from "@stylexjs/stylex";
import {
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  memo,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  AvailableCommand,
  ConfigOption,
  PromptAttachment,
  PromptReference,
  QueuedPrompt,
  SessionInfo,
  SessionStatus,
  TeamMember,
} from "../../protocol/ws-ui.ts";
import {
  attachmentUrl,
  filePickerAccept,
  resolveFileMimeType,
  uploadAttachment,
} from "../attachments.ts";
import { type Candidate, completionAction, menuKey } from "../completion.ts";
import {
  type CompletionTrigger,
  findTrigger,
  isLeadingMention,
  leadingMentionHandles,
  triggerKey,
} from "../completion-trigger.ts";
import { composerDrafts, useDraftReferences } from "../composer-drafts.ts";
import { placeConfigOptions } from "../config-placement.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { IconAction } from "../controls/icon-action.tsx";
import { fuzzyMatch } from "../fuzzy-match.ts";
import { handleLineEditingKey } from "../line-editor.ts";
import { continueList } from "../list-continuation.ts";
import { htmlListToMarkdown } from "../paste-list.ts";
import {
  completePath,
  entryText,
  mentionDir,
  type PathEntry,
  tabCompletion,
} from "../path-completion.ts";
import {
  caretOnFirstLine,
  caretOnLastLine,
  type HistoryCursor,
  stepHistory,
} from "../prompt-history.ts";
import { mergeReferences, referenceKey } from "../prompt-references.ts";
import {
  matchRecentFiles,
  mentionPath,
  mentionText,
  type RecentFile,
  recentFiles,
  sentMentions,
  useRecentFiles,
} from "../recent-files.ts";
import { waitsForUser } from "../seen-sessions.ts";
import { sessionPrompt } from "../session-prompt.ts";
import { completeCommand, matchCommands, pendingInputHint } from "../slash-commands.ts";
import { focus } from "../style/focus.ts";
import { styled } from "../style/styled.ts";
import {
  duration,
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
  when,
} from "../style/theme.stylex.ts";
import { replaceText } from "../text-field-edit.ts";
import { useCompletionMenu } from "../use-completion-menu.ts";
import { useWorkspaceEntries } from "../use-workspace-entries.ts";
import { CompletionMenu, completionOptionId } from "./completion-menu.tsx";
import { ModePicker } from "./mode-picker.tsx";
import { ModelPicker } from "./model-picker.tsx";
import { PresenceDot } from "./presence-dot.tsx";
import { ReferenceChips } from "./reference-chips.tsx";
import { SessionSettings } from "./session-settings.tsx";

export interface ComposerProps {
  sessionId: string;
  status: SessionStatus;
  configOptions: ConfigOption[];
  /** Explicit default values saved for this session's agent, by config option id. */
  configDefaults?: Record<string, string>;
  /** Slash commands offered in the completion menu while the draft is a single `/word`. */
  commands: AvailableCommand[];
  /** Guests currently invited into this session. */
  guests?: TeamMember[];
  /** Stable getter for all known sessions, read only while `/invite ` completion is active. */
  getSessions?: () => SessionInfo[];
  queuedPrompts: QueuedPrompt[];
  /** The session's sent prompts, oldest first, recalled with ↑/↓. */
  history: string[];
  /** The session's directory, as `SessionInfo.displayCwd`. */
  displayCwd: string;
  /** The session's host, as `SessionInfo.hostname`; its recent files show in the mention menu. */
  hostname?: string;
  /** The agent accepts messages into a running turn. */
  canSteer: boolean;
  /** MIME types the agent accepts as prompt attachments; empty hides attach controls. */
  acceptedAttachmentTypes: string[];
  /** `steer` asks to send the message into the running turn; the server queues it when it cannot. */
  onSend: (
    text: string,
    steer: boolean,
    attachments?: PromptAttachment[],
    references?: PromptReference[],
  ) => void;
  onSteerQueued: (promptId: string) => void;
  onDequeue: (promptId?: string) => void;
  /**
   * True while the draft edits a sent prompt: `onSend` then replaces that prompt, which waits for
   * the running turn to end, and Cancel calls `onCancelEdit`.
   */
  editing?: boolean;
  onCancelEdit?: () => void;
  /** Single-line minimized bar; false shows the full composer with pickers and queued list. */
  compact?: boolean;
  /** Expand from the minimized bar to the full composer. */
  onExpand?: () => void;
  /** Minimize the full composer; shown as a Minimize button in its top-right corner. */
  onMinimize?: () => void;
  onCancel: () => void;
  onSetConfig: (configId: string, value: string) => void;
  /** Pin (`value`) or clear (`null`) a saved default for this session's agent. */
  onSetDefault?: (configId: string, value: string | null) => void;
}

const MAX_TEXTAREA_HEIGHT = 200;

/** A row of the mention menu: a linked guest, a recent file, or an entry of the listed directory. */
type MentionRow =
  | { kind: "guest"; guest: TeamMember }
  | { kind: "recent"; file: RecentFile }
  | { kind: "entry"; entry: PathEntry };

/** How many workspace entries the mention menu lists; the rest show as "N more". */
const MENTION_LIMIT = 50;
/** How many recent files the mention menu lists above the workspace entries. */
const RECENT_LIMIT = 8;

/** The modifier that, with Enter, steers: ⌘ on Apple platforms, Ctrl elsewhere. */
const STEER_MODIFIER = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
/** The Minimize button's name, with the shortcut that also minimizes the dock. */
const MINIMIZE_LABEL = `Minimize (${STEER_MODIFIER === "⌘" ? "⌘J" : "Ctrl+J"})`;

function syncTextareaHeight(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  if (el.value) {
    el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`;
  }
}

export const Composer = memo(function Composer({
  sessionId,
  status,
  configOptions,
  configDefaults,
  commands,
  guests,
  getSessions,
  queuedPrompts,
  history,
  displayCwd,
  hostname,
  canSteer,
  acceptedAttachmentTypes,
  onSend,
  onSteerQueued,
  onDequeue,
  editing = false,
  onCancelEdit,
  compact = false,
  onExpand,
  onMinimize,
  onCancel,
  onSetConfig,
  onSetDefault,
}: ComposerProps) {
  const [draft, setDraft] = useState(() => composerDrafts.load(sessionId).text);
  /** Chat quotes and diagram elements attached to the draft prompt. */
  const references = useDraftReferences(sessionId);
  const [attachments, setAttachments] = useState<PromptAttachment[]>(
    () => composerDrafts.load(sessionId).attachments,
  );
  const [uploadingCount, setUploadingCount] = useState(0);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  /** The caret's offset in the draft, for finding an `@` mention before it. */
  const [caret, setCaret] = useState(() => draft.length);
  const [historyCursor, setHistoryCursor] = useState<HistoryCursor>(null);
  /** The user's own draft, kept while ↑/↓ show history entries in its place. */
  const [stash, setStash] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** Mentions picked from the menu for this draft; those still in it are recorded on send. */
  const pickedMentions = useRef(new Set<string>());
  const menuId = useId();

  // A draft loaded on mount (a restored draft or a prompt to edit) puts the caret at its end.
  useLayoutEffect(() => {
    const el = inputRef.current;
    el?.setSelectionRange(el.value.length, el.value.length);
  }, []);

  // Recalculate textarea height when switching between compact and expanded widths/paddings.
  useLayoutEffect(() => {
    void compact;
    syncTextareaHeight(inputRef.current);
  }, [compact]);

  const waitingForUser = waitsForUser(status);
  const isBusy = status === "running" || waitingForUser;
  const canAttach = acceptedAttachmentTypes.length > 0;
  const offerSteer = canSteer && isBusy && !editing;
  const hasContent = Boolean(draft.trim()) || attachments.length > 0 || references.length > 0;
  const canSubmit =
    status !== "connecting" && uploadingCount === 0 && hasContent && !(editing && isBusy);
  const { model, modelSettings, mode, sessionSettings } = placeConfigOptions(configOptions);
  const inputHint = pendingInputHint(commands, draft);

  const linkedGuests = guests ?? [];
  const linkedHandleSet = new Set(linkedGuests.map((g) => g.name));
  const linkedGuestIds = new Set(linkedGuests.map((g) => g.sessionId));
  const guestsByHandle = new Map(linkedGuests.map((g) => [g.name, g]));
  const routedHandles = leadingMentionHandles(draft, linkedHandleSet);
  const routeHint =
    routedHandles.length > 0 ? (
      <>
        <span>To</span>
        {routedHandles.map((h) => {
          const agentName = guestsByHandle.get(h)?.agentName;
          return (
            <span key={h}>
              <span {...stylex.props(styles.routeHandle)}>@{h}</span>
              {agentName && ` · ${agentName}`}
            </span>
          );
        })}
      </>
    ) : null;

  /** Start offset of a bare `./`/`../`/`~/` path whose popup was opened by Tab on ambiguity. */
  const [pathMenuStart, setPathMenuStart] = useState<number | null>(null);
  const trigger = findTrigger(draft, caret);
  const commandMatches = trigger?.kind === "command" ? matchCommands(commands, trigger.query) : [];
  const inviteMatches =
    trigger?.kind === "command_arg" && trigger.command === "invite"
      ? (getSessions?.() ?? []).filter((s) => {
          if (s.id === sessionId || s.status === "ended" || s.status === "error") return false;
          if (linkedGuestIds.has(s.id)) return false;
          const query = trigger.query.replace(/^@/, "");
          if (!query) return true;
          const haystack = `${s.name} ${s.title} ${s.agentName ?? ""} ${s.displayCwd}`;
          return fuzzyMatch(haystack, query) !== null;
        })
      : [];
  const uninviteMatches =
    trigger?.kind === "command_arg" && trigger.command === "uninvite"
      ? linkedGuests.filter((g) => {
          const q = trigger.query.replace(/^@/, "");
          if (q === g.name) return false;
          return !q || fuzzyMatch(g.name, q) !== null;
        })
      : [];
  const isFileTrigger = trigger?.kind === "mention" || trigger?.kind === "path";
  const mentionListDir = isFileTrigger ? mentionDir(trigger.query) : undefined;
  const entries = useWorkspaceEntries(sessionId, mentionListDir);
  const mention =
    isFileTrigger && mentionListDir !== undefined ? completePath(trigger.query, entries) : null;
  const recent = useRecentFiles(hostname);
  const mentionQuery = trigger?.kind === "mention" ? trigger.query : "";
  const guestMatches =
    trigger?.kind === "mention" && isLeadingMention(draft, trigger.start, linkedHandleSet)
      ? linkedGuests.filter((g) => !mentionQuery || fuzzyMatch(g.name, mentionQuery) !== null)
      : [];
  const recentShown =
    trigger?.kind === "mention"
      ? matchRecentFiles(recent, displayCwd, mentionQuery).slice(0, RECENT_LIMIT)
      : [];
  const recentTexts = new Set(recentShown.map((f) => mentionText(displayCwd, f.path)));
  const entriesListed = mention?.matches.slice(0, MENTION_LIMIT) ?? [];
  const entriesShown = entriesListed.filter(
    (entry) => !recentTexts.has(`${mention?.parent ?? ""}${entryText(entry)}`),
  );
  /** The mention rows in menu order: linked guests (when leading), recent files, then directory entries. */
  const mentionRows: MentionRow[] = [
    ...guestMatches.map((guest) => ({ kind: "guest" as const, guest })),
    ...recentShown.map((file) => ({ kind: "recent" as const, file })),
    ...entriesShown.map((entry) => ({ kind: "entry" as const, entry })),
  ];
  const hasGroupedMentions = guestMatches.length > 0 || recentShown.length > 0;
  const candidates: Candidate[] =
    trigger?.kind === "command_arg"
      ? trigger.command === "invite"
        ? inviteMatches.map((s) => ({
            key: s.id,
            label: `@${s.name}`,
            detail: [s.agentName, s.displayCwd].filter(Boolean).join(" · "),
            agent: s.agentName ?? s.command,
          }))
        : uninviteMatches.map((g) => ({
            key: g.sessionId,
            label: `@${g.name}`,
            detail: g.agentName ?? "",
            agent: g.agentName ?? "",
          }))
      : isFileTrigger
        ? mentionRows.map((row) =>
            row.kind === "guest"
              ? {
                  key: `guest:${row.guest.sessionId}`,
                  label: `@${row.guest.name}`,
                  detail: row.guest.agentName ?? "",
                  agent: row.guest.agentName ?? "",
                  group: "Guests",
                }
              : row.kind === "recent"
                ? {
                    key: `recent:${row.file.path}`,
                    label: mentionText(displayCwd, row.file.path),
                    matched: fuzzyMatch(mentionText(displayCwd, row.file.path), mentionQuery)
                      ?.positions,
                    icon: "clock" as const,
                    group: "Recent",
                  }
                : {
                    key: row.entry.name,
                    label: entryText(row.entry),
                    matched: fuzzyMatch(row.entry.name, mention?.partial ?? "")?.positions,
                    icon: row.entry.isDir ? ("folder" as const) : ("file" as const),
                    group: hasGroupedMentions ? "Files" : undefined,
                  },
          )
        : commandMatches.map((command) => ({
            key: command.name,
            label: `/${command.name}`,
            hint: command.inputHint,
            detail: command.description,
            tag: command.builtin ? "BotDepot" : undefined,
          }));
  // File mentions and bare paths start with no row active, so Tab completes like a shell.
  const menu = useCompletionMenu(
    triggerKey(trigger),
    candidates.length,
    isFileTrigger ? -1 : 0,
    true,
  );
  const showMenu = menu.open && (trigger?.kind !== "path" || pathMenuStart === trigger.start);

  /** Replace the draft programmatically; the caret goes to its end. */
  function updateDraft(text: string) {
    setDraft(text);
    composerDrafts.saveText(sessionId, text);
    setCaret(text.length);
    setHistoryCursor(null);
  }

  /** Show the history entry at `cursor` (or the stashed draft); setting the value puts the caret at its end. */
  function recall(cursor: HistoryCursor) {
    if (historyCursor === null) setStash(draft);
    const text = cursor === null ? stash : history[cursor];
    setDraft(text);
    composerDrafts.saveText(sessionId, text);
    setCaret(text.length);
    // A recalled `/command` must not open the menu, so ↑/↓ keep stepping through history.
    if (cursor !== null) menu.dismiss(triggerKey(findTrigger(text, text.length)));
    setHistoryCursor(cursor);
    requestAnimationFrame(() => syncTextareaHeight(inputRef.current));
  }

  /**
   * Step through history on ↑ (or Ctrl-P) at the first line and ↓ (or Ctrl-N) at the last line;
   * false leaves the key alone.
   */
  function onHistoryKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (e.shiftKey || e.altKey || e.metaKey || e.nativeEvent.isComposing) return false;
    const key = e.ctrlKey ? `Ctrl-${e.key.toLowerCase()}` : e.key;
    const step =
      key === "ArrowUp" || key === "Ctrl-p" ? -1 : key === "ArrowDown" || key === "Ctrl-n" ? 1 : 0;
    if (step === 0) return false;
    const el = e.currentTarget;
    const atEdge =
      step === -1
        ? caretOnFirstLine(draft, el.selectionStart)
        : caretOnLastLine(draft, el.selectionEnd);
    if (!atEdge) return false;
    const next = stepHistory(history.length, historyCursor, step);
    if (next === undefined) return false;
    e.preventDefault();
    recall(next);
    return true;
  }

  function send(
    text: string,
    steer = false,
    nextAttachments?: PromptAttachment[],
    nextReferences?: PromptReference[],
  ) {
    onSend(text, steer, nextAttachments, nextReferences);
    const mentioned = sentMentions(text, pickedMentions.current).flatMap(
      (m) => mentionPath(displayCwd, m) ?? [],
    );
    if (hostname) recentFiles.record(hostname, mentioned);
    pickedMentions.current.clear();
    updateDraft("");
    setAttachments([]);
    // A sent edit brings back the draft it replaced.
    if (editing) composerDrafts.cancelEdit(sessionId);
    else composerDrafts.clear(sessionId);
    setAttachError(null);
    if (inputRef.current) inputRef.current.style.height = "auto";
  }

  function submit(steer: boolean) {
    if (!canSubmit) return;
    const text = draft.trim();
    if (!text && attachments.length === 0 && references.length === 0) return;
    send(
      text,
      steer,
      attachments.length > 0 ? attachments : undefined,
      references.length > 0 ? references : undefined,
    );
  }

  async function attachFiles(files: File[]) {
    if (!canAttach || files.length === 0) return;
    setAttachError(null);
    const rejected: string[] = [];
    const accepted: { file: File; mimeType: string }[] = [];
    for (const file of files) {
      const mimeType = resolveFileMimeType(file);
      if (mimeType && acceptedAttachmentTypes.includes(mimeType)) {
        accepted.push({ file, mimeType });
      } else {
        rejected.push(file.name || mimeType || "file");
      }
    }
    if (rejected.length > 0) {
      setAttachError(`Unsupported file type: ${rejected.join(", ")}`);
    }
    if (accepted.length === 0) return;
    if (compact) onExpand?.();
    setUploadingCount((n) => n + accepted.length);
    for (const { file, mimeType } of accepted) {
      try {
        const uploaded = await uploadAttachment(sessionId, file, mimeType);
        const next = composerDrafts.appendAttachment(sessionId, uploaded);
        setAttachments(next);
      } catch (err) {
        setAttachError(err instanceof Error ? err.message : String(err));
      } finally {
        setUploadingCount((n) => Math.max(0, n - 1));
      }
    }
  }

  function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    if (canAttach) {
      const files: File[] = [];
      for (const item of e.clipboardData.items) {
        if (item.kind !== "file") continue;
        const file = item.getAsFile();
        if (file) files.push(file);
      }
      if (files.length > 0) {
        e.preventDefault();
        void attachFiles(files);
        return;
      }
    }
    const html = e.clipboardData.getData("text/html");
    const markdown = htmlListToMarkdown(html);
    if (markdown) {
      e.preventDefault();
      const el = e.currentTarget;
      replaceText(el, el.selectionStart, el.selectionEnd, markdown);
    }
  }

  function handleDragOver(e: DragEvent<HTMLDivElement>) {
    if (!canAttach || !e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    setDragging(true);
  }

  function handleDragLeave(e: DragEvent<HTMLDivElement>) {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setDragging(false);
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    if (!canAttach || e.dataTransfer.files.length === 0) return;
    e.preventDefault();
    setDragging(false);
    void attachFiles([...e.dataTransfer.files]);
  }

  function handleFilePick(e: ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files ? [...e.target.files] : [];
    e.target.value = "";
    if (picked.length > 0) void attachFiles(picked);
  }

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
    else send(`/${command.name}`);
  }

  /**
   * Complete the mention or bare path at `t` with `entry` in full, or with Tab's prefix rule when
   * omitted. A file ends the completion with a space; a directory keeps it open for its entries.
   */
  function completeMention(t: CompletionTrigger, entry?: PathEntry): boolean {
    if (!mention) return false;
    const result = entry
      ? { text: `${mention.parent}${entryText(entry)}`, entry }
      : tabCompletion(mention);
    if (!result) return false;
    if (result.entry) pickedMentions.current.add(result.text);
    const done = result.entry && !result.entry.isDir ? " " : "";
    const replaceStart = t.kind === "mention" ? t.start + 1 : t.start;
    replaceDraft(replaceStart, t.end, `${result.text}${done}`);
    if (done) setPathMenuStart(null);
    return true;
  }

  /** Insert a recent file's mention text; a file ends the mention, a directory keeps it open. */
  function completeRecent(t: CompletionTrigger, file: RecentFile) {
    const text = mentionText(displayCwd, file.path);
    pickedMentions.current.add(text);
    replaceDraft(t.start + 1, t.end, text.endsWith("/") ? text : `${text} `);
  }

  /** Complete the highlighted row, the sole row in the menu, or Tab's prefix completion. */
  function completeMentionRow(t: CompletionTrigger, index: number | undefined) {
    const row =
      index !== undefined
        ? mentionRows[index]
        : mentionRows.length === 1
          ? mentionRows[0]
          : undefined;
    if (row?.kind === "guest") {
      replaceDraft(t.start + 1, t.end, `${row.guest.name} `);
    } else if (row?.kind === "recent") {
      completeRecent(t, row.file);
    } else {
      completeMention(t, row?.entry);
    }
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
    const target = uninviteMatches[index];
    if (target) replaceDraft(t.start, t.end, `@${target.name} `);
  }

  function pick(index: number) {
    if (!trigger) return;
    if (trigger.kind === "mention" || trigger.kind === "path") completeMentionRow(trigger, index);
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
        if (trigger.kind === "mention" || trigger.kind === "path") {
          completeMentionRow(trigger, chosen);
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
        setPathMenuStart(null);
        menu.dismiss();
        break;
      default:
        return false;
    }
    e.preventDefault();
    return true;
  }

  function editQueued(qp: QueuedPrompt) {
    onDequeue(qp.id);
    if (qp.text) updateDraft(draft.trim() ? `${qp.text}\n${draft}` : qp.text);
    if (qp.attachments?.length) {
      setAttachments((prev) => {
        const next = [...(qp.attachments ?? []), ...prev];
        composerDrafts.saveAttachments(sessionId, next);
        return next;
      });
    }
    if (qp.references?.length) {
      composerDrafts.saveReferences(sessionId, mergeReferences(qp.references, references));
    }
    requestAnimationFrame(() => {
      syncTextareaHeight(inputRef.current);
      inputRef.current?.focus();
    });
  }

  function handleChange(e: ChangeEvent<HTMLTextAreaElement>) {
    const value = e.target.value;
    const nextCaret = e.target.selectionStart;
    setDraft(value);
    composerDrafts.saveText(sessionId, value);
    setCaret(nextCaret);
    if (pathMenuStart !== null) {
      const next = findTrigger(value, nextCaret);
      if (next?.kind !== "path" || next.start !== pathMenuStart) setPathMenuStart(null);
    }
    setHistoryCursor(null);
    syncTextareaHeight(e.target);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (showMenu && onMenuKeyDown(e)) return;
    if (
      trigger?.kind === "path" &&
      !showMenu &&
      completionAction(menuKey(e)) === "complete" &&
      candidates.length > 0
    ) {
      e.preventDefault();
      const completed =
        entriesShown.length === 1
          ? completeMention(trigger, entriesShown[0])
          : completeMention(trigger);
      if (!completed) setPathMenuStart(trigger.start);
      return;
    }
    if (handleLineEditingKey(e)) return;
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      if (e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        const el = e.currentTarget;
        const next = continueList(el.value, el.selectionStart, el.selectionEnd);
        if (next) {
          e.preventDefault();
          replaceText(el, next.edit.start, next.edit.end, next.edit.insert, next.caret);
        }
        return;
      }
      if (!e.shiftKey) {
        e.preventDefault();
        submit(offerSteer && routedHandles.length === 0 && (e.metaKey || e.ctrlKey));
        return;
      }
    }
    if (e.key === "ArrowUp" && !draft && queuedPrompts.length > 0) {
      e.preventDefault();
      const last = queuedPrompts[queuedPrompts.length - 1];
      editQueued(last);
      return;
    }
    onHistoryKeyDown(e);
  }

  const menuLabel = isFileTrigger
    ? guestMatches.length > 0
      ? "Guests & Files"
      : "Files"
    : trigger?.kind === "command_arg"
      ? trigger.command === "invite"
        ? "Invite session"
        : "Uninvite guest"
      : "Commands";
  const minimizeButton =
    !compact && onMinimize ? (
      <IconAction
        icon="down"
        label={MINIMIZE_LABEL}
        className="dock-minimize"
        onClick={onMinimize}
      />
    ) : null;

  return (
    <footer data-ui-spot="composer" {...styled("composer", styles.wrap)}>
      <div {...stylex.props(styles.track)}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: drop target wraps the composer box and its interactive textarea. */}
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          {...stylex.props(
            styles.box,
            compact && styles.boxCompact,
            dragging && styles.boxDragging,
          )}
        >
          {showMenu && (
            <CompletionMenu
              id={menuId}
              label={menuLabel}
              heading={{
                title: menuLabel,
                keys: isFileTrigger
                  ? "Tab complete · Enter insert · Esc close"
                  : "Tab complete · Enter run · Esc close",
              }}
              candidates={candidates}
              activeIndex={menu.active}
              more={(mention?.matches.length ?? 0) - entriesListed.length}
              placement="above"
              onHover={menu.setActive}
              onPick={pick}
            />
          )}
          {!compact && queuedPrompts.length > 0 && (
            <div {...styled("queued-prompts", styles.queuedList)}>
              {queuedPrompts.map((qp, idx) => (
                <div key={qp.id} {...stylex.props(styles.queuedBar)}>
                  <span {...stylex.props(styles.queuedLabel)}>
                    <AppIcon name="queue" />
                    {queuedPrompts.length > 1 ? `Queued #${idx + 1}` : "Queued"}
                  </span>
                  <button
                    type="button"
                    {...stylex.props(styles.queuedTextBtn, focus.ring)}
                    title="Click to edit in composer (or press ↑ in empty box)"
                    onClick={() => editQueued(qp)}
                  >
                    {qp.text || qp.attachments?.map((a) => a.name).join(", ")}
                  </button>
                  {offerSteer && (
                    <Button
                      variant="ghost"
                      size="small"
                      disabled={waitingForUser}
                      title={
                        status === "waiting_permission"
                          ? "Answer the permission request first"
                          : status === "waiting_input"
                            ? "Answer the input request first"
                            : "Send into the running turn now"
                      }
                      onClick={() => onSteerQueued(qp.id)}
                    >
                      <AppIcon name="steer" />
                      Steer
                    </Button>
                  )}
                  <Button
                    variant="icon"
                    size="small"
                    aria-label="Remove from queue"
                    title="Remove from queue"
                    onClick={() => onDequeue(qp.id)}
                  >
                    <AppIcon name="close" />
                  </Button>
                </div>
              ))}
            </div>
          )}

          {!compact && editing && (
            <div {...styled("composer-editing", styles.queuedList)}>
              <div {...stylex.props(styles.queuedBar)}>
                <span {...stylex.props(styles.queuedLabel)}>
                  <AppIcon name="edit" />
                  Editing
                </span>
                <span {...stylex.props(styles.editingNote)}>
                  {isBusy
                    ? "Send once the agent finishes this turn. Sending drops this prompt's reply and everything after it."
                    : "Sending drops this prompt's reply and everything after it."}
                </span>
                <Button
                  variant="ghost"
                  size="small"
                  title="Bring back the earlier draft"
                  onClick={onCancelEdit}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}

          {!compact && references.length > 0 && (
            <div {...styled("composer-references", styles.referenceList)}>
              <ReferenceChips
                references={references}
                onRemove={(key) =>
                  composerDrafts.saveReferences(
                    sessionId,
                    references.filter((ref) => referenceKey(ref) !== key),
                  )
                }
              />
            </div>
          )}

          {!compact && (attachments.length > 0 || uploadingCount > 0 || attachError) && (
            <div {...styled("composer-attachments", styles.attachmentList)}>
              {attachments.map((att) => (
                <div key={att.id} {...stylex.props(styles.attachmentItem)}>
                  {att.mimeType.startsWith("image/") ? (
                    <img
                      src={attachmentUrl(sessionId, att.id)}
                      alt={att.name}
                      title={att.name}
                      {...stylex.props(styles.attachmentThumb)}
                    />
                  ) : (
                    <span title={att.name} {...stylex.props(styles.attachmentChip)}>
                      <AppIcon name="page" size={14} />
                      <span {...stylex.props(styles.attachmentChipName)}>{att.name}</span>
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={`Remove ${att.name}`}
                    title="Remove attachment"
                    onClick={() =>
                      setAttachments((prev) => {
                        const next = prev.filter((item) => item.id !== att.id);
                        composerDrafts.saveAttachments(sessionId, next);
                        return next;
                      })
                    }
                    {...stylex.props(styles.attachmentRemove, focus.ring)}
                  >
                    <AppIcon name="close" size={12} />
                  </button>
                </div>
              ))}
              {uploadingCount > 0 && <span {...stylex.props(styles.hint)}>Uploading…</span>}
              {attachError && (
                <span role="alert" {...stylex.props(styles.attachError)}>
                  {attachError}
                </span>
              )}
            </div>
          )}

          <div {...stylex.props(styles.editor, compact && styles.editorCompact)}>
            <div {...stylex.props(styles.inputRow, compact && styles.inputRowCompact)}>
              {status !== "idle" && status !== "running" && (
                <span {...stylex.props(styles.statusDot, compact && styles.statusDotCompact)}>
                  <PresenceDot status={status} />
                </span>
              )}
              <textarea
                ref={inputRef}
                rows={1}
                aria-label="Prompt"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={showMenu}
                aria-controls={showMenu ? menuId : undefined}
                aria-activedescendant={
                  showMenu && menu.active >= 0 ? completionOptionId(menuId, menu.active) : undefined
                }
                value={draft}
                placeholder={sessionPrompt(status)}
                onChange={handleChange}
                onPaste={handlePaste}
                onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
                onKeyDown={onKeyDown}
                {...stylex.props(styles.textarea, compact && styles.textareaCompact)}
              />
              {minimizeButton && <span {...stylex.props(styles.minimize)}>{minimizeButton}</span>}
            </div>

            <div
              {...styled("composer-actions", styles.boxFooter, compact && styles.boxFooterCompact)}
            >
              {!compact && (
                <div {...stylex.props(styles.pickers)}>
                  {model && (
                    <ModelPicker
                      model={model}
                      settings={modelSettings}
                      configDefaults={configDefaults}
                      onSetConfig={onSetConfig}
                      onSetDefault={onSetDefault}
                    />
                  )}
                  {mode && (
                    <ModePicker
                      option={mode}
                      defaultValue={configDefaults?.[mode.id]}
                      onSetConfig={onSetConfig}
                      onSetDefault={onSetDefault}
                    />
                  )}
                  {sessionSettings.length > 0 && (
                    <SessionSettings
                      options={sessionSettings}
                      configDefaults={configDefaults}
                      onSetConfig={onSetConfig}
                      onSetDefault={onSetDefault}
                    />
                  )}
                </div>
              )}

              <div {...stylex.props(styles.actions)}>
                {!compact && routeHint && (
                  <span {...styled("composer-route-hint", styles.hint)}>{routeHint}</span>
                )}
                {!compact && !routeHint && inputHint && (
                  <span {...stylex.props(styles.hint)}>{inputHint}</span>
                )}
                {!compact && offerSteer && hasContent && routedHandles.length === 0 && (
                  <Button
                    variant="ghost"
                    size="small"
                    aria-label="Steer"
                    disabled={!canSubmit || waitingForUser}
                    title={
                      status === "waiting_permission"
                        ? "Answer the permission request first"
                        : status === "waiting_input"
                          ? "Answer the input request first"
                          : `Send into the running turn now (${STEER_MODIFIER}+Enter)`
                    }
                    onClick={() => submit(true)}
                  >
                    <kbd {...stylex.props(styles.kbd)}>{STEER_MODIFIER}↵</kbd>
                    Steer
                  </Button>
                )}
                {!compact && canAttach && (
                  <>
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept={filePickerAccept(acceptedAttachmentTypes)}
                      onChange={handleFilePick}
                      {...stylex.props(styles.fileInput)}
                    />
                    <Button
                      variant="icon"
                      size="small"
                      aria-label="Attach file"
                      title="Attach file (or paste / drop)"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <AppIcon name="attach" />
                    </Button>
                  </>
                )}
                {compact && editing && onExpand && (
                  <button
                    type="button"
                    onClick={onExpand}
                    title="Show the edit"
                    {...stylex.props(styles.queuedPill, focus.ring)}
                  >
                    <AppIcon name="edit" />
                    Editing
                  </button>
                )}
                {compact && references.length > 0 && onExpand && (
                  <button
                    type="button"
                    onClick={onExpand}
                    title="Show attached context"
                    {...stylex.props(styles.queuedPill, focus.ring)}
                  >
                    <AppIcon name="quote" />
                    {references.length} {references.length === 1 ? "ref" : "refs"}
                  </button>
                )}
                {compact && queuedPrompts.length > 0 && onExpand && (
                  <button
                    type="button"
                    onClick={onExpand}
                    title="Show queued prompts"
                    {...stylex.props(styles.queuedPill, focus.ring)}
                  >
                    <AppIcon name="queue" />
                    {queuedPrompts.length} queued
                  </button>
                )}
                {isBusy && (
                  <Button
                    variant="icon"
                    size="small"
                    aria-label="Stop"
                    title={
                      queuedPrompts.length > 0
                        ? "Stop the current turn and send the next queued prompt"
                        : "Stop the current turn"
                    }
                    onClick={onCancel}
                  >
                    <AppIcon name="stop" />
                  </Button>
                )}
                <Button
                  key={compact ? "compact" : "expanded"}
                  className="send-button"
                  variant={compact ? "icon" : "primary"}
                  size="small"
                  style={compact ? { opacity: 1 } : { width: sizes.controlSmall, paddingInline: 0 }}
                  disabled={!canSubmit}
                  aria-label={editing ? "Send edit" : isBusy ? "Queue" : "Send"}
                  title={
                    editing
                      ? isBusy
                        ? "Wait for the agent to finish this turn"
                        : "Send edit (Enter) · New line (Shift+Enter)"
                      : offerSteer
                        ? `Queue (Enter) · Steer (${STEER_MODIFIER}+Enter) · New line (Shift+Enter)`
                        : isBusy
                          ? "Queue (Enter) · New line (Shift+Enter)"
                          : "Send (Enter) · New line (Shift+Enter)"
                  }
                  aria-keyshortcuts="Enter"
                  onClick={() => submit(false)}
                >
                  <AppIcon name="send" size={16} />
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
});

const styles = stylex.create({
  wrap: {
    display: { default: "flex", [when.print]: "none" },
    justifyContent: "center",
    flexShrink: 0,
    width: "100%",
    paddingBlock: `${space.xs} ${space.lg}`,
    paddingInlineStart: {
      default: space.xl3,
      [when.narrow]: space.lg,
    },
    /** Less the dock's `--dock-overlap`, so the box lines up with the timeline frame. */
    paddingInlineEnd: {
      default: `calc(${space.xl3} - var(--dock-overlap, 0px))`,
      [when.narrow]: `calc(${space.lg} - var(--dock-overlap, 0px))`,
    },
  },
  track: {
    width: "100%",
    maxWidth: sizes.frameWidth,
  },
  box: {
    position: "relative",
    borderRadius: radius.lg,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: theme.borderControl, ":focus-within": theme.accent },
    backgroundColor: theme.surface,
    boxShadow: {
      default: "none",
      ":focus-within": `0 0 0 3px color-mix(in srgb, ${theme.accent} 18%, transparent)`,
    },
    transitionProperty: "border-color, box-shadow, background-color",
    transitionDuration: duration.fast,
    outlineStyle: {
      default: "none",
      [when.forcedColors]: { default: "none", ":focus-within": "solid" },
    },
    outlineWidth: 2,
    outlineOffset: 2,
  },
  boxCompact: {
    borderColor: { default: theme.border, ":focus-within": theme.accent },
    backgroundColor: { default: theme.canvas, ":focus-within": theme.surface },
  },
  boxDragging: {
    borderColor: theme.accent,
    borderStyle: "dashed",
  },
  fileInput: {
    display: "none",
  },
  referenceList: {
    paddingTop: space.sm,
    paddingInline: space.md,
  },
  attachmentList: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.sm,
    paddingTop: space.sm,
    paddingInline: space.md,
  },
  attachmentItem: {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
  },
  attachmentThumb: {
    display: "block",
    width: 48,
    height: 48,
    objectFit: "cover",
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
  },
  attachmentChip: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    height: 32,
    maxWidth: 200,
    paddingInlineStart: space.sm,
    paddingInlineEnd: space.xl,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    backgroundColor: theme.surfaceRaised,
    color: theme.textBody,
    fontSize: fontSize.xs,
  },
  attachmentChipName: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  attachmentRemove: {
    position: "absolute",
    top: -6,
    right: -6,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 18,
    height: 18,
    padding: 0,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.borderControl,
    borderRadius: radius.full,
    backgroundColor: theme.surface,
    color: { default: theme.textMuted, ":hover": theme.text },
    cursor: "pointer",
  },
  attachError: {
    color: theme.error,
    fontSize: fontSize.xs,
  },
  editor: {
    display: "flex",
    flexDirection: "column",
  },
  editorCompact: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: space.sm,
    paddingTop: space.xxs,
    paddingBottom: space.xxs,
    paddingInlineStart: space.md,
    paddingInlineEnd: space.sm,
  },
  inputRow: {
    display: "flex",
    alignItems: "flex-start",
    gap: space.sm,
    paddingInlineStart: space.md,
    /** Puts the Minimize button in line with the footer's Send button below it. */
    paddingInlineEnd: space.sm,
  },
  inputRowCompact: {
    flex: 1,
    minWidth: 0,
    alignItems: "flex-end",
    paddingInlineStart: 0,
    paddingInlineEnd: 0,
  },
  /** Centers the Minimize button on the prompt's first line. */
  minimize: {
    display: "inline-flex",
    flexShrink: 0,
    marginTop: space.sm,
  },
  /** The Minimize button over an ended session's continue panel. */

  statusDot: {
    display: "inline-flex",
    alignItems: "center",
    marginTop: space.md,
    height: `calc(${fontSize.sm} * ${lineHeight.normal})`,
    flexShrink: 0,
  },
  statusDotCompact: {
    marginTop: 0,
    height: sizes.controlSmall,
    alignSelf: "center",
  },

  queuedList: {
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
    paddingBlock: `${space.sm} 0`,
    paddingInline: space.sm,
  },
  queuedBar: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    paddingBlock: space.xxs,
    paddingInline: `${space.sm} ${space.xxs}`,
    backgroundColor: theme.surfaceRaised,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: theme.borderStrong,
    borderRadius: radius.md,
    fontSize: fontSize.xs,
  },
  queuedLabel: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
    color: theme.accentStrong,
    flexShrink: 0,
  },
  editingNote: {
    flex: 1,
    minWidth: 0,
    color: theme.textMuted,
  },
  queuedTextBtn: {
    flex: 1,
    textAlign: "left",
    backgroundColor: "transparent",
    borderWidth: 0,
    padding: 0,
    fontFamily: "inherit",
    fontSize: "inherit",
    color: { default: theme.text, ":hover": theme.accentStrong },
    cursor: "pointer",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  textarea: {
    display: "block",
    flex: 1,
    minWidth: 0,
    minHeight: space.xl3,
    maxHeight: MAX_TEXTAREA_HEIGHT,
    paddingTop: space.md,
    paddingBottom: space.xs,
    paddingInline: 0,
    resize: "none",
    overflowY: "auto",
    borderWidth: 0,
    outlineStyle: "none",
    backgroundColor: "transparent",
    color: theme.text,
    fontFamily: theme.sans,
    /** 16px on touch screens, where iOS Safari zooms into smaller text fields on focus. */
    fontSize: { default: fontSize.sm, [when.noHover]: fontSize.base },
    lineHeight: lineHeight.normal,
    "::placeholder": { color: theme.textMuted },
  },
  textareaCompact: {
    minHeight: sizes.controlSmall,
    paddingTop: space.xs,
    paddingBottom: space.xs,
  },
  boxFooter: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingTop: space.xs,
    paddingBottom: space.sm,
    paddingInline: space.sm,
  },
  boxFooterCompact: {
    paddingTop: 0,
    paddingBottom: 0,
    paddingInline: 0,
    flexShrink: 0,
  },
  queuedPill: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    minHeight: sizes.controlSmall,
    paddingInline: space.sm,
    borderWidth: 0,
    borderRadius: radius.md,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
    color: { default: theme.textMuted, ":hover": theme.text },
    fontFamily: "inherit",
    fontSize: fontSize.xs,
    whiteSpace: "nowrap",
    flexShrink: 0,
    cursor: "pointer",
  },
  pickers: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    minWidth: 0,
  },
  /** A routed guest's handle in the footer hint: the one emphasized word. */
  routeHandle: {
    color: theme.textBody,
    fontWeight: fontWeight.medium,
  },
  hint: {
    display: { default: "inline-flex", [when.noHover]: "none" },
    alignItems: "center",
    gap: space.xs,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    whiteSpace: "nowrap",
  },
  kbd: {
    display: { default: "inline", [when.noHover]: "none" },
    paddingInline: space.xs,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.sm,
    backgroundColor: theme.surfaceRaised,
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
  },
  actions: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    marginInlineStart: "auto",
    flexShrink: 0,
  },
});
