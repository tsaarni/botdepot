/** Seamless prompt composer integrated into the chat panel with auto-grow, slash commands, and the model, mode, and session settings pickers. */
import * as stylex from "@stylexjs/stylex";
import {
  type ChangeEvent,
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
  QueuedPrompt,
  SessionStatus,
} from "../../protocol/ws-ui.ts";
import { placeConfigOptions } from "../config-placement.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import {
  caretOnFirstLine,
  caretOnLastLine,
  type HistoryCursor,
  stepHistory,
} from "../prompt-history.ts";
import { sessionPrompt } from "../session-prompt.ts";
import {
  commandQuery,
  completeCommand,
  matchCommands,
  pendingInputHint,
} from "../slash-commands.ts";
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
import { ContinuePanel } from "./continue-panel.tsx";
import { ModePicker } from "./mode-picker.tsx";
import { ModelPicker } from "./model-picker.tsx";
import { SessionSettings } from "./session-settings.tsx";
import { SessionStatusIcon } from "./session-status-icon.tsx";
import { SlashCommandMenu, slashCommandOptionId } from "./slash-command-menu.tsx";

export interface ComposerProps {
  status: SessionStatus;
  /** A copy that no agent has been attached to yet; its command attaches the first one. */
  awaitingAgent: boolean;
  configOptions: ConfigOption[];
  /** Slash commands offered in the popup while the draft is a single `/word`. */
  commands: AvailableCommand[];
  queuedPrompts: QueuedPrompt[];
  /** The session's sent prompts, oldest first, recalled with ↑/↓. */
  history: string[];
  /** Shown once the session has ended: the terminal command that continues it. */
  continueCommand?: string;
  /** The session's directory, as `SessionInfo.displayCwd`. */
  displayCwd: string;
  /** The configured agent that runs this session's command, when this browser may launch it. */
  launchAgentName?: string;
  /** Launch that agent on the server host to continue the session. */
  onLaunchAgent?: () => Promise<unknown>;
  /** The agent accepts messages into a running turn. */
  canSteer: boolean;
  /** `steer` asks to send the text into the running turn; the server queues it when it cannot. */
  onSend: (text: string, steer: boolean) => void;
  onSteerQueued: (promptId: string) => void;
  onDequeue: (promptId?: string) => void;
  /** Single-line minimized bar; false shows the full composer with pickers and queued list. */
  compact?: boolean;
  /** Expand from the minimized bar to the full composer. */
  onExpand?: () => void;
  onCancel: () => void;
  onSetConfig: (configId: string, value: string) => void;
}

const MAX_TEXTAREA_HEIGHT = 200;

/** The modifier that, with Enter, steers: ⌘ on Apple platforms, Ctrl elsewhere. */
const STEER_MODIFIER = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";

function syncTextareaHeight(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  if (el.value) {
    el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`;
  }
}

export const Composer = memo(function Composer({
  status,
  awaitingAgent,
  configOptions,
  commands,
  queuedPrompts,
  history,
  continueCommand,
  displayCwd,
  launchAgentName,
  onLaunchAgent,
  canSteer,
  onSend,
  onSteerQueued,
  onDequeue,
  compact = false,
  onExpand,
  onCancel,
  onSetConfig,
}: ComposerProps) {
  const [draft, setDraft] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [menuDismissed, setMenuDismissed] = useState(false);
  const [historyCursor, setHistoryCursor] = useState<HistoryCursor>(null);
  /** The user's own draft, kept while ↑/↓ show history entries in its place. */
  const [stash, setStash] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const menuId = useId();

  // Recalculate textarea height when switching between compact and expanded widths/paddings.
  useLayoutEffect(() => {
    void compact;
    syncTextareaHeight(inputRef.current);
  }, [compact]);

  const isEnded = status === "ended" || status === "error";
  const isBusy = status === "running" || status === "waiting_permission";
  const offerSteer = canSteer && isBusy;
  const canSubmit = !isEnded && status !== "connecting" && Boolean(draft.trim());
  const { model, modelSettings, mode, sessionSettings } = placeConfigOptions(configOptions);

  const query = isEnded || menuDismissed ? null : commandQuery(draft);
  const matches = query === null ? [] : matchCommands(commands, query);
  const menuOpen = matches.length > 0;
  const active = Math.min(activeIndex, matches.length - 1);
  const inputHint = pendingInputHint(commands, draft);

  function updateDraft(text: string) {
    setDraft(text);
    setActiveIndex(0);
    setMenuDismissed(false);
    setHistoryCursor(null);
  }

  /** Show the history entry at `cursor` (or the stashed draft); setting the value puts the caret at its end. */
  function recall(cursor: HistoryCursor) {
    if (historyCursor === null) setStash(draft);
    const text = cursor === null ? stash : history[cursor];
    setDraft(text);
    setActiveIndex(0);
    // A recalled `/command` must not open the popup, so ↑/↓ keep stepping through history.
    setMenuDismissed(cursor !== null);
    setHistoryCursor(cursor);
    requestAnimationFrame(() => syncTextareaHeight(inputRef.current));
  }

  /** Step through history on ↑ at the first line or ↓ at the last line; false leaves the key alone. */
  function onHistoryKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing) return false;
    const el = e.currentTarget;
    const step = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    if (step === 0) return false;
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

  function send(text: string, steer = false) {
    onSend(text, steer);
    updateDraft("");
    if (inputRef.current) inputRef.current.style.height = "auto";
  }

  function submit(steer: boolean) {
    if (!canSubmit) return;
    const text = draft.trim();
    if (!text) return;
    send(text, steer);
  }

  /** Fill in `/name ` so the user can type its input. */
  function complete(command: AvailableCommand) {
    updateDraft(completeCommand(command));
    inputRef.current?.focus();
  }

  /** Run a command that takes no input; complete one that does. */
  function pick(command: AvailableCommand) {
    if (command.inputHint || status === "connecting") complete(command);
    else send(`/${command.name}`);
  }

  function onMenuKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): boolean {
    const command = matches[active];
    switch (e.key) {
      case "ArrowDown":
        setActiveIndex((active + 1) % matches.length);
        break;
      case "ArrowUp":
        setActiveIndex((active - 1 + matches.length) % matches.length);
        break;
      case "Tab":
        if (e.shiftKey) return false;
        complete(command);
        break;
      case "Enter":
        if (e.shiftKey || e.nativeEvent.isComposing) return false;
        pick(command);
        break;
      case "Escape":
        e.stopPropagation();
        setMenuDismissed(true);
        break;
      default:
        return false;
    }
    e.preventDefault();
    return true;
  }

  function editQueued(promptId: string, text: string) {
    onDequeue(promptId);
    updateDraft(draft.trim() ? `${text}\n${draft}` : text);
    requestAnimationFrame(() => {
      syncTextareaHeight(inputRef.current);
      inputRef.current?.focus();
    });
  }

  function handleChange(e: ChangeEvent<HTMLTextAreaElement>) {
    updateDraft(e.target.value);
    syncTextareaHeight(e.target);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (menuOpen && onMenuKeyDown(e)) return;
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit(offerSteer && (e.metaKey || e.ctrlKey));
      return;
    }
    if (e.key === "ArrowUp" && !draft && queuedPrompts.length > 0) {
      e.preventDefault();
      const last = queuedPrompts[queuedPrompts.length - 1];
      editQueued(last.id, last.text);
      return;
    }
    onHistoryKeyDown(e);
  }

  return (
    <footer {...styled("composer", styles.wrap)}>
      <div {...stylex.props(styles.track)}>
        <div {...stylex.props(styles.box, compact && styles.boxCompact)}>
          {menuOpen && (
            <SlashCommandMenu
              id={menuId}
              commands={matches}
              activeIndex={active}
              onHover={setActiveIndex}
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
                    onClick={() => editQueued(qp.id, qp.text)}
                  >
                    {qp.text}
                  </button>
                  {offerSteer && (
                    <Button
                      variant="ghost"
                      size="small"
                      disabled={status === "waiting_permission"}
                      title={
                        status === "waiting_permission"
                          ? "Answer the permission request first"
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

          {isEnded && continueCommand ? (
            compact ? (
              <button
                type="button"
                onClick={onExpand}
                {...styled("dock-hint", styles.endedHint, focus.ring)}
              >
                <SessionStatusIcon status={status} decorative />
                <span {...stylex.props(styles.endedHintText)}>
                  {sessionPrompt(status, awaitingAgent).hint}
                </span>
              </button>
            ) : (
              <ContinuePanel
                failed={status === "error"}
                awaitingAgent={awaitingAgent}
                command={continueCommand}
                displayCwd={displayCwd}
                launchAgentName={launchAgentName}
                onLaunch={onLaunchAgent}
              />
            )
          ) : (
            <div {...stylex.props(styles.editor, compact && styles.editorCompact)}>
              {compact && status !== "idle" && (
                <span {...stylex.props(styles.compactStatus)}>
                  <SessionStatusIcon status={status} decorative />
                </span>
              )}
              <textarea
                ref={inputRef}
                rows={1}
                aria-label="Prompt"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={menuOpen}
                aria-controls={menuOpen ? menuId : undefined}
                aria-activedescendant={menuOpen ? slashCommandOptionId(menuId, active) : undefined}
                value={draft}
                placeholder={sessionPrompt(status, awaitingAgent).placeholder}
                disabled={isEnded}
                onChange={handleChange}
                onKeyDown={onKeyDown}
                {...stylex.props(styles.textarea, compact && styles.textareaCompact)}
              />

              <div
                {...styled(
                  "composer-actions",
                  styles.boxFooter,
                  compact && styles.boxFooterCompact,
                )}
              >
                {!compact && (
                  <div {...stylex.props(styles.pickers)}>
                    {model && (
                      <ModelPicker
                        model={model}
                        settings={modelSettings}
                        disabled={isEnded}
                        onSetConfig={onSetConfig}
                      />
                    )}
                    {mode && (
                      <ModePicker option={mode} disabled={isEnded} onSetConfig={onSetConfig} />
                    )}
                    {sessionSettings.length > 0 && (
                      <SessionSettings
                        options={sessionSettings}
                        disabled={isEnded}
                        onSetConfig={onSetConfig}
                      />
                    )}
                  </div>
                )}

                <div {...stylex.props(styles.actions)}>
                  {!compact && inputHint && <span {...stylex.props(styles.hint)}>{inputHint}</span>}
                  {!compact && offerSteer && draft.trim() && (
                    <span {...stylex.props(styles.hint)}>
                      <kbd {...stylex.props(styles.kbd)}>{STEER_MODIFIER}↵</kbd> steer
                    </span>
                  )}
                  {!compact && queuedPrompts.length > 0 && !draft && (
                    <span {...stylex.props(styles.hint)}>
                      <kbd {...stylex.props(styles.kbd)}>↑</kbd> edit queued
                    </span>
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
                    style={
                      compact ? { opacity: 1 } : { width: sizes.controlSmall, paddingInline: 0 }
                    }
                    disabled={!canSubmit}
                    aria-label={isBusy ? "Queue" : "Send"}
                    title={
                      offerSteer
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
          )}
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
    paddingInline: {
      default: space.xl3,
      [when.narrow]: space.lg,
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
  compactStatus: {
    display: "inline-flex",
    alignItems: "center",
    alignSelf: "center",
    minHeight: sizes.controlSmall,
    flexShrink: 0,
  },
  endedHint: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    width: "100%",
    minHeight: sizes.control,
    paddingTop: space.xs,
    paddingBottom: space.xs,
    paddingInline: space.md,
    borderWidth: 0,
    borderRadius: radius.lg,
    backgroundColor: "transparent",
    color: theme.textMuted,
    fontFamily: "inherit",
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
    textAlign: "start",
    cursor: "pointer",
  },
  endedHintText: {
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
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
    width: "100%",
    minHeight: space.xl3,
    maxHeight: MAX_TEXTAREA_HEIGHT,
    paddingTop: space.md,
    paddingBottom: space.xs,
    paddingInline: space.md,
    resize: "none",
    overflowY: "auto",
    borderWidth: 0,
    outlineStyle: "none",
    backgroundColor: "transparent",
    color: theme.text,
    fontFamily: theme.sans,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
    "::placeholder": { color: theme.textMuted },
  },
  textareaCompact: {
    flex: 1,
    minWidth: 0,
    minHeight: sizes.controlSmall,
    paddingTop: space.xs,
    paddingBottom: space.xs,
    paddingInline: 0,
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
  hint: {
    display: { default: "inline-flex", [when.noHover]: "none" },
    alignItems: "center",
    gap: space.xs,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    whiteSpace: "nowrap",
  },
  kbd: {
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
