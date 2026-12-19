/** Seamless prompt composer integrated into the chat panel with auto-grow, slash commands, and the model, mode, and session settings pickers. */

import * as stylex from "@stylexjs/stylex";
import {
  type ChangeEvent,
  type ClipboardEvent,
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
import { waitsForUser } from "../../shared/session-status.ts";
import { parseLeadingMentions } from "../../shared/team-frame.ts";
import { filePickerAccept } from "../attachments.ts";
import { CompletionMenu, completionOptionId } from "../completion/completion-menu.tsx";
import { PresenceDot } from "../components/presence-dot.tsx";
import { ReferenceChips } from "../components/reference-chips.tsx";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { IconAction } from "../controls/icon-action.tsx";
import { looks } from "../controls/looks.ts";
import { handleLineEditingKey } from "../line-editor.ts";
import { IS_APPLE, MOD_LABEL } from "../mod-key.ts";
import { mergeReferences, referenceKey } from "../prompt-references.ts";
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
import { AttachmentList } from "./attachment-list.tsx";
import { composerDrafts, useDraftReferences } from "./composer-drafts.ts";
import { ConfigPicker } from "./config-picker.tsx";
import { placeConfigOptions } from "./config-placement.ts";
import { continueList } from "./list-continuation.ts";
import { htmlListToMarkdown } from "./paste-list.ts";
import {
  caretOnFirstLine,
  caretOnLastLine,
  type HistoryCursor,
  stepHistory,
} from "./prompt-history.ts";
import { sessionPrompt } from "./session-prompt.ts";
import { SessionSettings } from "./session-settings.tsx";
import { pendingInputHint } from "./slash-commands.ts";
import { teamMembers } from "./team-members.ts";
import { useAttachments } from "./use-attachments.ts";
import { useComposerCompletion } from "./use-composer-completion.ts";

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
  /** Sessions that invited this one, which `/part` can leave. */
  hosts?: TeamMember[];
  /** Stable getter for all known sessions, read only while `/invite ` completion is active. */
  getSessions?: () => SessionInfo[];
  queuedPrompts: QueuedPrompt[];
  /** The session's sent prompts, oldest first, recalled with ↑/↓. */
  history: string[];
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

/** The Minimize button's name, with the shortcut that also minimizes the dock. */
const MINIMIZE_LABEL = `Minimize (${IS_APPLE ? "⌘J" : "Ctrl+J"})`;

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
  hosts,
  getSessions,
  queuedPrompts,
  history,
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
  const attach = useAttachments(sessionId, acceptedAttachmentTypes, () => {
    if (compact) onExpand?.();
  });
  const { attachments, canAttach } = attach;
  /** The caret's offset in the draft, for finding an `@` mention before it. */
  const [caret, setCaret] = useState(() => draft.length);
  const [historyCursor, setHistoryCursor] = useState<HistoryCursor>(null);
  /** The user's own draft, kept while ↑/↓ show history entries in its place. */
  const [stash, setStash] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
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
  const offerSteer = canSteer && isBusy && !editing;
  const hasContent = Boolean(draft.trim()) || attachments.length > 0 || references.length > 0;
  const canSubmit =
    status !== "connecting" && attach.uploadingCount === 0 && hasContent && !(editing && isBusy);
  const { model, modelSettings, mode, sessionSettings } = placeConfigOptions(configOptions);
  const inputHint = pendingInputHint(commands, draft);

  const members = teamMembers(guests, hosts);
  const membersByHandle = new Map(members.map((m) => [m.name, m]));
  const routedHandles = parseLeadingMentions(draft, membersByHandle.keys()).names;
  const routeHint =
    routedHandles.length > 0 ? (
      <>
        <span>To</span>
        {routedHandles.map((h) => {
          const agentName = membersByHandle.get(h)?.agentName;
          return (
            <span key={h}>
              <span {...stylex.props(styles.routeHandle)}>@{h}</span>
              {agentName && ` · ${agentName}`}
            </span>
          );
        })}
      </>
    ) : null;

  const completion = useComposerCompletion({
    sessionId,
    status,
    draft,
    caret,
    commands,
    members,
    guests,
    getSessions,
    inputRef,
    onRun: (text) => send(text),
  });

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
    if (cursor !== null) completion.suppressFor(text);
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
    updateDraft("");
    attach.clear();
    // A sent edit brings back the draft it replaced.
    if (editing) composerDrafts.cancelEdit(sessionId);
    else composerDrafts.clear(sessionId);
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

  function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    if (attach.pasteFiles(e)) return;
    const html = e.clipboardData.getData("text/html");
    const markdown = htmlListToMarkdown(html);
    if (markdown) {
      e.preventDefault();
      const el = e.currentTarget;
      replaceText(el, el.selectionStart, el.selectionEnd, markdown);
    }
  }

  function editQueued(qp: QueuedPrompt) {
    onDequeue(qp.id);
    if (qp.text) updateDraft(draft.trim() ? `${qp.text}\n${draft}` : qp.text);
    if (qp.attachments?.length) {
      attach.prepend(qp.attachments);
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
    completion.draftChanged(value, nextCaret);
    setHistoryCursor(null);
    syncTextareaHeight(e.target);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (completion.onKeyDown(e)) return;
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
        <div
          {...attach.dropTarget}
          {...stylex.props(
            styles.box,
            compact && styles.boxCompact,
            attach.dragging && styles.boxDragging,
          )}
        >
          {completion.showMenu && (
            <CompletionMenu
              id={menuId}
              label={completion.menuLabel}
              heading={{
                title: completion.menuLabel,
                keys: completion.menuKeys,
              }}
              candidates={completion.candidates}
              activeIndex={completion.menu.active}
              more={completion.more}
              placement="above"
              onHover={completion.menu.setActive}
              onPick={completion.pick}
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
                    {...stylex.props(looks.truncate, styles.queuedTextBtn, focus.ring)}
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

          {!compact && (
            <AttachmentList
              sessionId={sessionId}
              attachments={attachments}
              uploading={attach.uploadingCount > 0}
              error={attach.error}
              onRemove={attach.remove}
            />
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
                aria-expanded={completion.showMenu}
                aria-controls={completion.showMenu ? menuId : undefined}
                aria-activedescendant={
                  completion.showMenu && completion.menu.active >= 0
                    ? completionOptionId(menuId, completion.menu.active)
                    : undefined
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
                    <ConfigPicker
                      kind="model"
                      uiSpot="model-picker"
                      option={model}
                      settings={modelSettings}
                      configDefaults={configDefaults}
                      onSetConfig={onSetConfig}
                      onSetDefault={onSetDefault}
                    />
                  )}
                  {mode && (
                    <ConfigPicker
                      kind="mode"
                      uiSpot="mode-picker"
                      option={mode}
                      configDefaults={configDefaults}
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
                          : `Send into the running turn now (${MOD_LABEL}+Enter)`
                    }
                    onClick={() => submit(true)}
                  >
                    <kbd {...stylex.props(styles.kbd)}>{MOD_LABEL}↵</kbd>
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
                      onChange={attach.pickFiles}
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
                        ? `Queue (Enter) · Steer (${MOD_LABEL}+Enter) · New line (Shift+Enter)`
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
