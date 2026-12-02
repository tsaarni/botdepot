/** Slim single-line top bar: sessions drawer toggle with signal dot, session metadata, and controls. */
import * as stylex from "@stylexjs/stylex";
import { type KeyboardEvent, memo, useLayoutEffect, useRef, useState } from "react";
import type { SessionData, UsageInfo } from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { costLabel } from "../cost-label.ts";
import { focus } from "../style/focus.ts";
import { styled } from "../style/styled.ts";
import {
  duration,
  fontSize,
  fontWeight,
  layer,
  letterSpacing,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
  when,
} from "../style/theme.stylex.ts";
import { StepsButton } from "./steps-button.tsx";

const IS_MAC = typeof navigator !== "undefined" && /mac/i.test(navigator.platform);
const DRAWER_SHORTCUT = IS_MAC ? "⌘B" : "Ctrl+B";

export interface SessionAttention {
  permissionCount: number;
  firstPermissionId: string | null;
  errorCount: number;
  unreadCount: number;
}

export interface SessionHeaderProps {
  drawerOpen: boolean;
  sessionCount: number;
  attention: SessionAttention;
  onToggleDrawer: () => void;
  onGoHome: () => void;
  onOpenSettings: () => void;
  settingsOpen: boolean;
  onJumpToSession: (id: string) => void;
  connected: boolean;
  session:
    | Pick<
        SessionData,
        "id" | "status" | "title" | "agentName" | "command" | "cwd" | "displayCwd" | "usage"
      >
    | null
    | undefined;
  /** Name the open session. */
  onRename: (title: string) => void;
  /** End the open session's live agent while keeping the transcript. */
  onTerminate?: () => void;
  /** Delete the open stopped session. */
  onDelete?: () => void;
}

function menuTooltip(
  drawerOpen: boolean,
  sessionCount: number,
  attention: SessionAttention,
): string {
  if (drawerOpen) return "Close sessions";
  const parts: string[] = [];
  if (attention.permissionCount > 0) parts.push(`${attention.permissionCount} needs permission`);
  if (attention.unreadCount > 0) parts.push(`${attention.unreadCount} unread`);
  if (parts.length > 0) return `Sessions · ${parts.join(", ")}`;
  return `Sessions (${sessionCount})`;
}

/** The session's name; a click turns it into a field. Enter or leaving it saves, Escape cancels. */
function SessionTitle({ title, onRename }: { title: string; onRename: (title: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const editing = draft !== null;

  useLayoutEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  function save() {
    if (draft === null) return;
    const name = draft.trim();
    if (name && name !== title) onRename(name);
    setDraft(null);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      save();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setDraft(null);
    }
  }

  if (editing) {
    return (
      <input
        ref={inputRef}
        aria-label="Session name"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={save}
        {...styled("session-title-input", styles.titleInput)}
      />
    );
  }
  return (
    <h1 {...stylex.props(styles.title)}>
      <button
        type="button"
        title="Rename"
        data-ui-spot="session-title"
        onClick={() => setDraft(title)}
        {...styled("session-title", styles.titleButton, focus.ring)}
      >
        {title}
      </button>
    </h1>
  );
}

export const SessionHeader = memo(function SessionHeader({
  drawerOpen,
  sessionCount,
  attention,
  onToggleDrawer,
  onGoHome,
  onOpenSettings,
  settingsOpen,
  onJumpToSession,
  connected,
  session,
  onRename,
  onTerminate,
  onDelete,
}: SessionHeaderProps) {
  const live = Boolean(session && session.status !== "ended" && session.status !== "error");
  const dotTone =
    !drawerOpen && attention.permissionCount > 0
      ? "warning"
      : !drawerOpen && attention.errorCount > 0
        ? "error"
        : !drawerOpen && attention.unreadCount > 0
          ? "accent"
          : null;

  return (
    <header data-ui-spot="top-bar" {...styled("masthead", styles.header)}>
      <div {...stylex.props(styles.start)}>
        <div data-ui-spot="sessions-toggle" {...stylex.props(styles.menuWrap)}>
          <Button
            variant="icon"
            size="small"
            aria-label={drawerOpen ? "Close sessions" : "Open sessions"}
            aria-expanded={drawerOpen}
            aria-keyshortcuts={IS_MAC ? "Meta+B" : "Control+B"}
            title={`${menuTooltip(drawerOpen, sessionCount, attention)} (${DRAWER_SHORTCUT})`}
            onClick={onToggleDrawer}
          >
            <AppIcon name={drawerOpen ? "sessionsClose" : "sessions"} size={16} />
          </Button>
          {dotTone && (
            <span
              aria-hidden="true"
              {...stylex.props(
                styles.cornerDot,
                dotTone === "warning"
                  ? styles.dotWarning
                  : dotTone === "error"
                    ? styles.dotError
                    : styles.dotAccent,
              )}
            />
          )}
        </div>
        <button
          type="button"
          data-ui-spot="brand-button"
          onClick={onGoHome}
          title="Back to start screen"
          {...styled("brand-button", styles.brand, focus.ring)}
        >
          <span aria-hidden="true" {...stylex.props(styles.brandMark)}>
            <AppIcon name="bot" size={13} />
          </span>
          <span {...stylex.props(styles.brandName)}>BotDepot</span>
        </button>
        {!connected && (
          <span
            role="status"
            {...stylex.props(styles.badge, styles.badgeError)}
            title="Reconnecting to server"
          >
            <AppIcon name="offline" size={12} />
            offline
          </span>
        )}
      </div>

      <div {...stylex.props(styles.middle)}>
        {session && (
          <>
            <SessionTitle title={session.title} onRename={onRename} />
            <span aria-hidden="true" {...stylex.props(styles.sep, styles.wideOnly)}>
              ·
            </span>
            <span {...stylex.props(styles.metaAgent, styles.wideOnly)}>
              {session.agentName ?? session.command}
            </span>
            <span aria-hidden="true" {...stylex.props(styles.sep, styles.wideOnly)}>
              ·
            </span>
            <span title={session.cwd} {...stylex.props(styles.metaCwd)}>
              {session.displayCwd}
            </span>
          </>
        )}
      </div>

      <div {...stylex.props(styles.end)}>
        {attention.permissionCount > 0 && attention.firstPermissionId && (
          <button
            type="button"
            data-ui-spot="attention-pill"
            onClick={() => {
              if (attention.firstPermissionId) onJumpToSession(attention.firstPermissionId);
            }}
            title="Jump to session waiting for permission"
            {...styled("attention-pill", styles.attnPill, focus.ring)}
          >
            <AppIcon name="permission" size={12} />
            <span {...stylex.props(styles.wideOnly)}>
              {attention.permissionCount} needs permission
            </span>
          </button>
        )}
        {session?.usage?.cost && <CostChip cost={session.usage.cost} />}
        {session?.usage?.context && <ContextGauge usage={session.usage} />}
        {session && <StepsButton />}
        {session && live && onTerminate && (
          <HeaderConfirmButton
            key={`${session.id}-quit`}
            icon="terminate"
            label="Quit agent"
            title={`Quit ${session.agentName ?? session.command} (keeps transcript)`}
            prompt={`Quit ${session.agentName ?? session.command}?`}
            confirmLabel="Quit"
            confirmClassName="header-quit-confirm"
            onConfirm={onTerminate}
          />
        )}
        {session && !live && onDelete && (
          <HeaderConfirmButton
            key={`${session.id}-delete`}
            icon="trash"
            label="Delete session"
            title="Delete session"
            prompt="Delete session?"
            confirmLabel="Delete"
            confirmClassName="header-delete-confirm"
            onConfirm={onDelete}
          />
        )}
        <Button
          variant="icon"
          size="small"
          data-ui-spot="settings-button"
          aria-label="Settings"
          aria-pressed={settingsOpen}
          title="Settings"
          onClick={onOpenSettings}
        >
          <AppIcon name="preferences" size={16} />
        </Button>
      </div>
    </header>
  );
});

/** Top-bar icon button with inline danger confirmation (used for quitting an agent or deleting a stopped session). */
function HeaderConfirmButton({
  icon,
  label,
  title,
  prompt,
  confirmLabel,
  confirmClassName,
  onConfirm,
}: {
  icon: "terminate" | "trash";
  label: string;
  title: string;
  prompt: string;
  confirmLabel: string;
  confirmClassName: string;
  onConfirm: () => void;
}) {
  const [confirming, setConfirming] = useState(false);

  if (confirming) {
    return (
      <span data-ui-spot="session-action" {...styled(confirmClassName, styles.quitConfirm)}>
        <span {...stylex.props(styles.wideOnly)}>{prompt}</span>
        <button
          type="button"
          onClick={() => {
            setConfirming(false);
            onConfirm();
          }}
          {...stylex.props(styles.quitConfirmDanger, focus.ring)}
        >
          {confirmLabel}
        </button>
        <button
          type="button"
          onClick={() => setConfirming(false)}
          {...stylex.props(styles.quitConfirmCancel, focus.ring)}
        >
          Cancel
        </button>
      </span>
    );
  }

  return (
    <Button
      variant="icon"
      size="small"
      data-ui-spot="session-action"
      aria-label={label}
      title={title}
      onClick={() => setConfirming(true)}
    >
      <AppIcon name={icon} size={16} />
    </Button>
  );
}

/** Share of the context window above which the gauge turns to the warning color. */
const CONTEXT_WARNING = 0.8;

/** The session's cost so far in the agent's unit (USD, Kiro credits); the text hides on small screens. */
function CostChip({ cost }: { cost: NonNullable<UsageInfo["cost"]> }) {
  const label = costLabel(cost);
  return (
    <span
      data-ui-spot="cost-chip"
      title={`Cost so far: ${label}`}
      {...styled("cost-chip", styles.gauge)}
    >
      <AppIcon name="cost" />
      <span {...stylex.props(styles.gaugeText)}>{label}</span>
    </span>
  );
}

/** The context window as a small meter; token counts, when known, are in its tooltip. */
function ContextGauge({ usage }: { usage: UsageInfo }) {
  const share = Math.max(0, Math.min(1, usage.context?.share ?? 0));
  const percent = Math.round(share * 100);
  const high = share >= CONTEXT_WARNING;
  const used = usage.context?.used;
  const size = usage.context?.size;
  const tokens =
    used !== undefined && size !== undefined
      ? `${Math.round(used / 1000)}k of ${Math.round(size / 1000)}k tokens (${percent}%)`
      : `${percent}% used`;
  const label = `Context window: ${tokens}`;
  return (
    <span
      data-ui-spot="context-gauge"
      title={label}
      {...styled("context-gauge", styles.gauge, high && styles.gaugeHigh)}
    >
      <AppIcon name="gauge" />
      <span aria-hidden="true" {...stylex.props(styles.gaugeTrack)}>
        <span {...stylex.props(styles.gaugeFill(`${percent}%`), high && styles.gaugeFillHigh)} />
      </span>
      <span {...stylex.props(styles.gaugeText)}>{percent}%</span>
    </span>
  );
}

const pillIn = stylex.keyframes({
  from: { opacity: 0, transform: "scale(0.97)" },
  to: { opacity: 1, transform: "scale(1)" },
});

const styles = stylex.create({
  header: {
    flexShrink: 0,
    zIndex: layer.header,
    display: { default: "grid", [when.print]: "none" },
    gridTemplateColumns: "auto minmax(0, 1fr) auto",
    alignItems: "center",
    columnGap: space.md,
    minHeight: `calc(${sizes.control} + ${space.sm})`,
    paddingBlock: space.xs,
    paddingInline: space.md,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: theme.border,
    backgroundColor: `color-mix(in srgb, ${theme.canvas} 85%, transparent)`,
    backdropFilter: "saturate(140%) blur(12px)",
  },
  start: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    minWidth: 0,
  },
  menuWrap: {
    position: "relative",
    display: "inline-flex",
  },
  cornerDot: {
    position: "absolute",
    top: space.xxs,
    right: space.xxs,
    width: space.sm,
    height: space.sm,
    borderRadius: radius.full,
    borderWidth: 2,
    borderStyle: "solid",
    borderColor: theme.canvas,
    pointerEvents: "none",
  },
  dotAccent: { backgroundColor: theme.accent },
  dotWarning: { backgroundColor: theme.warning },
  dotError: { backgroundColor: theme.error },
  brand: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.sm,
    borderWidth: 0,
    paddingBlock: space.xxs,
    paddingInline: space.xs,
    borderRadius: radius.sm,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceRaised },
    color: theme.text,
    fontFamily: "inherit",
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.snug,
    whiteSpace: "nowrap",
    cursor: "pointer",
  },
  brandMark: {
    display: "inline-grid",
    placeItems: "center",
    width: space.xl,
    height: space.xl,
    borderRadius: radius.md,
    backgroundColor: theme.accentSurface,
    color: theme.accentStrong,
  },
  brandName: {
    display: { default: "inline", [when.smallScreen]: "none" },
  },
  /** Agent, directory, and pill labels give way to the title on a small screen. */
  wideOnly: {
    display: { default: "inline", [when.smallScreen]: "none" },
  },
  middle: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    minWidth: 0,
  },
  title: {
    margin: 0,
    fontSize: fontSize.sm,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.tight,
    color: theme.text,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    flexShrink: 1,
    minWidth: 0,
  },
  /** Reads as the title; only its color changes on hover. */
  titleButton: {
    display: "block",
    maxWidth: "100%",
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: "transparent",
    fontFamily: "inherit",
    fontSize: "inherit",
    fontWeight: "inherit",
    lineHeight: "inherit",
    color: { default: theme.text, ":hover": theme.accentStrong },
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    cursor: "text",
    transitionProperty: "color",
    transitionDuration: duration.fast,
  },
  titleInput: {
    flexShrink: 1,
    minWidth: 0,
    width: "24ch",
    paddingBlock: 0,
    paddingInline: space.xs,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.accent,
    borderRadius: radius.sm,
    backgroundColor: theme.surface,
    color: theme.text,
    fontFamily: theme.sans,
    fontSize: fontSize.sm,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.tight,
    outlineStyle: "none",
  },
  sep: {
    color: theme.borderStrong,
    fontSize: fontSize.xs,
    flexShrink: 0,
  },
  metaAgent: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
    whiteSpace: "nowrap",
    flexShrink: 0,
  },
  metaCwd: {
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    color: theme.textMuted,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    minWidth: 0,
    flexShrink: 2,
  },
  badge: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    flexShrink: 0,
    paddingBlock: space.xxs,
    paddingInline: space.sm,
    borderWidth: 1,
    borderStyle: "solid",
    borderRadius: radius.full,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.tight,
  },
  badgeError: {
    backgroundColor: theme.errorSurface,
    borderColor: theme.errorBorder,
    color: theme.error,
  },
  end: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    flexShrink: 0,
  },
  attnPill: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    paddingBlock: space.xxs,
    paddingInline: space.sm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: theme.warningBorder, ":hover": theme.warning },
    borderRadius: radius.full,
    backgroundColor: theme.warningSurface,
    color: theme.warning,
    fontFamily: theme.sans,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
    fontVariantNumeric: "tabular-nums",
    lineHeight: lineHeight.tight,
    whiteSpace: "nowrap",
    cursor: "pointer",
    transitionProperty: "border-color",
    transitionDuration: duration.fast,
    animationName: pillIn,
    animationDuration: duration.fast,
    animationTimingFunction: "ease-out",
  },
  gauge: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.sm,
    height: sizes.controlSmall,
    paddingInline: space.sm,
    borderRadius: radius.md,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
    cursor: "default",
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
  },
  gaugeHigh: {
    color: theme.warning,
  },
  gaugeTrack: {
    display: "block",
    width: space.xl3,
    height: space.xs,
    borderRadius: radius.full,
    backgroundColor: theme.surfaceHover,
    overflow: "hidden",
  },
  gaugeFill: (width: string) => ({
    display: "block",
    width,
    height: "100%",
    borderRadius: radius.full,
    backgroundColor: theme.accent,
  }),
  gaugeFillHigh: {
    backgroundColor: theme.warning,
  },
  gaugeText: {
    display: { default: "inline", [when.smallScreen]: "none" },
  },
  quitConfirm: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    flexShrink: 0,
    color: theme.textBody,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.tight,
    whiteSpace: "nowrap",
  },
  quitConfirmDanger: {
    paddingBlock: space.xxs,
    paddingInline: space.sm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.errorBorder,
    borderRadius: radius.sm,
    backgroundColor: theme.errorSurface,
    color: theme.error,
    fontFamily: theme.sans,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.tight,
    cursor: "pointer",
  },
  quitConfirmCancel: {
    paddingBlock: space.xxs,
    paddingInline: space.xs,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
    color: { default: theme.textMuted, ":hover": theme.text },
    fontFamily: theme.sans,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.tight,
    cursor: "pointer",
  },
});
