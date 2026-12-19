/** Slim single-line top bar: sessions drawer toggle with signal dot, session metadata, and controls. */

import * as stylex from "@stylexjs/stylex";
import { type KeyboardEvent, memo, type Ref, useLayoutEffect, useRef, useState } from "react";
import type { QuotaInfo, SessionData, TeamMember, UsageInfo } from "../../protocol/ws-ui.ts";
import { isStopped } from "../../shared/session-status.ts";
import { AgentLogo } from "../components/agent-logo.tsx";
import { PresenceDot } from "../components/presence-dot.tsx";
import { formatStatus } from "../components/status-label.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { looks } from "../controls/looks.ts";
import { Popover } from "../controls/popover.tsx";
import { costLabel } from "../cost-label.ts";
import { IS_APPLE } from "../mod-key.ts";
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
import { LogoMark } from "./logo-mark.tsx";
import { SessionMenu, type SessionMenuHandle } from "./session-menu.tsx";
import { StepsButton } from "./steps-button.tsx";
import { UsagePane } from "./usage-pane.tsx";

const DRAWER_SHORTCUT = IS_APPLE ? "⌘⇧E" : "Ctrl+Shift+E";

export interface SessionAttention {
  waitingCount: number;
  firstWaitingId: string | null;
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
  onJumpToSession: (id: string) => void;
  connected: boolean;
  session:
    | Pick<
        SessionData,
        | "id"
        | "status"
        | "title"
        | "agentName"
        | "command"
        | "cwd"
        | "displayCwd"
        | "usage"
        | "quota"
        | "features"
        | "guests"
        | "hosts"
        | "name"
      >
    | null
    | undefined;
  /** Imperative handle for opening the `⋯` menu from `#ui:` spotlight links. */
  menuRef?: Ref<SessionMenuHandle>;
  /** Name the open session. */
  onRename: (title: string) => void;
  /** Ask the agent for the account's limits, when the usage popover opens. */
  onRefreshQuota: () => void;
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
  if (attention.waitingCount > 0) parts.push(`${attention.waitingCount} waiting for you`);
  if (attention.unreadCount > 0) parts.push(`${attention.unreadCount} unread`);
  if (parts.length > 0) return `Sessions · ${parts.join(", ")}`;
  return `Sessions (${sessionCount})`;
}

/** The session's name; a click turns it into a field. Enter or leaving it saves, Escape cancels. */
/**
 * The session's title, renamed in place on click. `lockedName` is the session's `@name` while it is
 * in a team chat: the title then cannot change, and a lock icon and tooltip say why.
 */
function SessionTitle({
  title,
  lockedName,
  onRename,
}: {
  title: string;
  lockedName?: string;
  onRename: (title: string) => void;
}) {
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
  if (lockedName) {
    return (
      <h1 {...stylex.props(looks.truncate, styles.title)}>
        <span
          data-ui-spot="session-title"
          title={`This session is @${lockedName} in a team chat, so its name stays fixed. Remove it from the team to rename it.`}
          {...styled("session-title", looks.truncate, styles.titleLocked)}
        >
          {title}
          <AppIcon name="locked" size={12} />
        </span>
      </h1>
    );
  }
  return (
    <h1 {...stylex.props(looks.truncate, styles.title)}>
      <button
        type="button"
        title="Rename"
        data-ui-spot="session-title"
        onClick={() => setDraft(title)}
        {...styled("session-title", looks.truncate, styles.titleButton, focus.ring)}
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
  onJumpToSession,
  connected,
  session,
  menuRef,
  onRename,
  onRefreshQuota,
  onTerminate,
  onDelete,
}: SessionHeaderProps) {
  const live = Boolean(session && !isStopped(session.status));
  // `features` outlives the agent; only a connected one can answer a quota read.
  const readsQuota =
    live && session?.status !== "disconnected" && session?.features?.canReadQuota === true;
  const { firstWaitingId } = attention;
  const dotTone =
    !drawerOpen && attention.waitingCount > 0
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
            aria-keyshortcuts={IS_APPLE ? "Meta+Shift+E" : "Control+Shift+E"}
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
          <span {...stylex.props(styles.brandMark)}>
            <LogoMark size={20} />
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
            <SessionTitle
              title={session.title}
              lockedName={
                session.guests?.length || session.hosts?.length ? session.name : undefined
              }
              onRename={onRename}
            />
            <span aria-hidden="true" {...stylex.props(styles.sep, styles.wideOnly)}>
              ·
            </span>
            <span {...stylex.props(styles.metaAgent)}>
              <AgentLogo agent={session.agentName ?? session.command} size={12} />
              {session.agentName ?? session.command}
            </span>
            <span aria-hidden="true" {...stylex.props(styles.sep, styles.wideOnly)}>
              ·
            </span>
            <span title={session.cwd} {...stylex.props(looks.truncate, styles.metaCwd)}>
              {session.displayCwd}
            </span>
            {Boolean(session.guests?.length || session.hosts?.length) && (
              <>
                <span aria-hidden="true" {...stylex.props(styles.sep, styles.wideOnly)}>
                  ·
                </span>
                <TeamPill
                  guests={session.guests ?? []}
                  hosts={session.hosts ?? []}
                  onOpen={onJumpToSession}
                />
              </>
            )}
          </>
        )}
      </div>

      <div {...stylex.props(styles.end)}>
        {firstWaitingId && (
          <button
            type="button"
            data-ui-spot="attention-pill"
            onClick={() => onJumpToSession(firstWaitingId)}
            title="Jump to the first session waiting for permission or input"
            {...styled("attention-pill", looks.enter, styles.attnPill, focus.ring)}
          >
            <AppIcon name="permission" size={12} />
            <span {...stylex.props(styles.wideOnly)}>{attention.waitingCount} waiting for you</span>
          </button>
        )}
        {session?.usage?.cost && <CostChip cost={session.usage.cost} />}
        {session && (session.usage?.context || readsQuota || session.quota) && (
          <ContextGauge
            key={`usage:${session.id}`}
            usage={session.usage}
            quota={session.quota}
            readsQuota={readsQuota}
            onRefreshQuota={onRefreshQuota}
          />
        )}
        {session && <StepsButton />}
        <SessionMenu
          key={session?.id ?? "global"}
          ref={menuRef}
          session={
            session
              ? {
                  id: session.id,
                  title: session.title,
                  agentLabel: session.agentName ?? session.command,
                  live,
                }
              : undefined
          }
          onOpenSettings={onOpenSettings}
          onTerminate={onTerminate}
          onDelete={onDelete}
        />
      </div>
    </header>
  );
});

/**
 * The session's team chat at a glance: the guests it invited (`Team · @reviewer`) and the chats it
 * is a guest in (`Guest in @coder`). Each name opens that session; a presence dot shows what
 * that agent is doing, and an ended member dims, so it stands out.
 */
function TeamPill({
  guests,
  hosts,
  onOpen,
}: {
  guests: TeamMember[];
  hosts: TeamMember[];
  onOpen: (sessionId: string) => void;
}) {
  const member = (m: TeamMember) => (
    <button
      key={m.sessionId}
      type="button"
      onClick={() => onOpen(m.sessionId)}
      title={`@${m.name} · ${[m.agentName, formatStatus(m.status)].filter(Boolean).join(" · ")}. Open its session.`}
      {...stylex.props(
        styles.teamMember,
        m.status === "ended" && styles.teamMemberEnded,
        focus.ring,
      )}
    >
      <PresenceDot status={m.status} />
      <span {...stylex.props(styles.teamName)}>{`@${m.name}`}</span>
    </button>
  );
  return (
    <span data-ui-spot="team-chat" {...styled("header-guests", styles.team)}>
      <AppIcon name="team" size={12} />
      {guests.length > 0 && <span {...stylex.props(styles.teamLabel)}>Team ·</span>}
      {guests.map(member)}
      {hosts.length > 0 && (
        <span {...stylex.props(styles.teamLabel)}>
          {guests.length > 0 ? "· Guest in" : "Guest in"}
        </span>
      )}
      {hosts.map(member)}
    </span>
  );
}

/** Share of the context window above which the gauge turns to the warning color. */
const CONTEXT_WARNING = 0.8;

/** The session's cost so far in the agent's unit (USD, Kiro credits); the text hides in a narrow app column. */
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

/**
 * The context window as a small meter, or only its icon before the agent reports it. A click opens
 * the usage popover and, with `readsQuota`, asks the connected agent for the account's limits.
 */
function ContextGauge({
  usage,
  quota,
  readsQuota,
  onRefreshQuota,
}: {
  usage?: UsageInfo;
  quota?: QuotaInfo;
  readsQuota: boolean;
  onRefreshQuota: () => void;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const context = usage?.context;
  const share = Math.max(0, Math.min(1, context?.share ?? 0));
  const percent = Math.round(share * 100);
  const high = share >= CONTEXT_WARNING;
  const label = context ? `Context window: ${percent}% used` : "Usage";
  const toggle = (ev: React.MouseEvent<HTMLButtonElement>) => {
    if (anchor) {
      setAnchor(null);
      return;
    }
    setAnchor(ev.currentTarget);
    if (readsQuota) onRefreshQuota();
  };
  return (
    <>
      <button
        type="button"
        data-ui-spot="context-gauge"
        title={
          readsQuota
            ? `${label}. Click for usage and account limits`
            : `${label}. Click for details`
        }
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={anchor !== null}
        onClick={toggle}
        {...styled(
          "context-gauge",
          styles.gauge,
          styles.gaugeButton,
          high && styles.gaugeHigh,
          focus.ring,
        )}
      >
        <AppIcon name="gauge" />
        {context && (
          <>
            <span aria-hidden="true" {...stylex.props(styles.gaugeTrack)}>
              <span
                {...stylex.props(styles.gaugeFill(`${percent}%`), high && styles.gaugeFillHigh)}
              />
            </span>
            <span {...stylex.props(styles.gaugeText)}>{percent}%</span>
          </>
        )}
      </button>
      {anchor && (
        <Popover
          anchor={anchor}
          onClose={() => setAnchor(null)}
          ariaLabel="Usage"
          className="usage-popover"
          width={296}
        >
          <UsagePane usage={usage} quota={quota} showLimits={readsQuota || quota !== undefined} />
        </Popover>
      )}
    </>
  );
}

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
    display: "inline-flex",
    color: theme.accent,
  },
  brandName: {
    display: { default: "inline", [when.narrowApp]: "none" },
  },
  /** Agent, directory, and pill labels give way to the title in a narrow app column. */
  wideOnly: {
    display: { default: "inline", [when.narrowApp]: "none" },
  },
  middle: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    minWidth: 0,
  },
  /** Padded, with the padding taken back by margins, so the clip leaves room for the focus ring. */
  title: {
    marginBlock: `calc(-1 * ${space.xs})`,
    marginInline: `calc(-1 * ${space.xs})`,
    paddingBlock: space.xs,
    paddingInline: space.xs,
    fontSize: fontSize.sm,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.tight,
    color: theme.text,
    flexShrink: 1,
    minWidth: 0,
  },
  /** Reads as the title; only its color changes on hover. */
  /** A title fixed by a team chat: plain text with a lock, no rename affordance. */
  titleLocked: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    maxWidth: "100%",
    color: theme.text,
    cursor: "default",
  },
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
  /**
   * A quiet accent pill, so a team chat is noticeable without competing with the title. In a tight
   * header it shrinks with the title, cutting member names short, instead of running into the end.
   */
  team: {
    display: { default: "inline-flex", [when.narrowApp]: "none" },
    alignItems: "center",
    gap: space.xs,
    flexShrink: 1,
    minWidth: 0,
    paddingBlock: space.xxs,
    paddingInline: space.sm,
    borderRadius: radius.full,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.accentBorder,
    backgroundColor: theme.accentSurface,
    color: theme.textBody,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
    whiteSpace: "nowrap",
  },
  teamLabel: {
    flexShrink: 0,
  },
  /** A team member: opens its session; color-only hover. */
  teamMember: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xxs,
    minWidth: 0,
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: "transparent",
    fontFamily: "inherit",
    fontSize: "inherit",
    fontWeight: fontWeight.medium,
    color: { default: theme.accentStrong, ":hover": theme.text },
    cursor: "pointer",
  },
  teamName: {
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  teamMemberEnded: {
    color: { default: theme.textMuted, ":hover": theme.text },
  },
  metaAgent: {
    display: { default: "inline-flex", [when.narrowApp]: "none" },
    alignItems: "center",
    gap: space.xs,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    whiteSpace: "nowrap",
    flexShrink: 0,
  },
  metaCwd: {
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    color: theme.textMuted,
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
  gaugeButton: {
    borderWidth: 0,
    paddingBlock: 0,
    cursor: "pointer",
    fontFamily: "inherit",
    color: { default: theme.textMuted, ":hover": theme.text },
    transitionProperty: "background-color, color",
    transitionDuration: duration.fast,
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
    display: { default: "inline", [when.narrowApp]: "none" },
  },
});
