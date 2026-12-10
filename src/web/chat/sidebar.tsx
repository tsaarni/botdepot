/** Foldable sessions drawer: sessions by recent activity or by directory, hover details, and cleanup. */
import * as stylex from "@stylexjs/stylex";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LaunchAgent, SessionInfo } from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { ConfirmPopover, type ConfirmRequest } from "../controls/confirm-popover.tsx";
import { matchingAgent } from "../matching-agent.ts";
import {
  formatShortRelative,
  isSessionUnread,
  type SeenMap,
  waitsForUser,
} from "../seen-sessions.ts";
import {
  type DrawerSort,
  groupSessionsByDirectory,
  groupSessionsByTime,
  primaryHost,
  remoteHost,
  splitDirectory,
} from "../session-groups.ts";
import { browserPreferences, createStoredValue, useStoredValue } from "../stored-value.ts";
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
import { AgentLogo } from "./agent-logo.tsx";
import { FolderLaunch } from "./folder-launch.tsx";
import { PresenceDot } from "./presence-dot.tsx";
import { SessionActions } from "./session-actions.tsx";
import { SessionCard } from "./session-card.tsx";

/** Action slots per drawer row: Continue or Terminate, then `⋯` for the rest. */
/** Put on each session row, so hovering anywhere over it shows its action buttons. */
const sessionRowHost = stylex.defaultMarker();
/** Put on each folder or day heading, so hovering it shows its action buttons. */
const groupHeadingHost = stylex.defaultMarker();
/** A heading's action is in use: its agent list or confirmation is open, or a start is pending. */
const GROUP_ACTION_IN_USE =
  ':has(.session-group-actions [aria-expanded="true"], .session-group-actions [aria-busy="true"])';
const DRAWER_ACTION_BUDGET = 2;
/** The action buttons' width: `DRAWER_ACTION_BUDGET` buttons and the space around them. */
const actionsWidth = `calc(${sizes.controlSmall} * 2 + ${space.xs} * 2)`;

const HEADER_HEIGHT = `calc(${sizes.control} + ${space.sm})`;

export interface SidebarProps {
  sessions: SessionInfo[];
  selectedId: string | null;
  seenAt: SeenMap;
  onSelectSession: (id: string) => void;
  onDeleteSessions: (ids: string[]) => void;
  /** Copy a whole session into a new one, named "*title* (copy)". */
  onCopySession: (id: string) => void;
  /** End a live session's agent and keep the session. */
  onTerminateSession: (id: string) => void;
  /** Agents this browser may launch, for continuing ended sessions and starting new ones; empty when launching is off. */
  launchAgents: LaunchAgent[];
  /** The server host, the only one whose folders offer New session. */
  launchHostname?: string;
  /** Start `agentId` in `cwd`; resolves with the new session's id. */
  onLaunch: (agentId: string, cwd: string) => Promise<string>;
  /** Restart an ended session's configured agent in its directory. */
  onContinueSession: (id: string) => Promise<string>;
  onClearEnded: () => void;
}

/** How long the hover card stays after the pointer leaves, so it can cross the gap to the card. */
const CARD_CLOSE_MS = 200;
/** How long the pointer must rest on another row before an open card switches to it. */
const CARD_SWITCH_MS = 120;

interface HoveredSession {
  session: SessionInfo;
  top: number;
}

/** How the drawer orders sessions. */
const drawerSort = createStoredValue<DrawerSort>(
  browserPreferences,
  "botdepot:drawer-sort",
  (raw) => (raw === "directory" ? "directory" : "recent"),
);

/** Keys of the drawer groups the user folded. */
const drawerCollapsed = createStoredValue<string[]>(
  browserPreferences,
  "botdepot:drawer-collapsed",
  (raw) => (Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : []),
  (keys) => keys.length === 0,
);

/** The confirmation for deleting a group, naming how many sessions are still live. */
function deleteGroupPrompt(
  label: string,
  sessions: SessionInfo[],
): { title: string; body: string } {
  const n = sessions.length;
  const live = sessions.filter((s) => s.status !== "ended" && s.status !== "error").length;
  const title = `Delete ${n} session${n === 1 ? "" : "s"} in ${label}?`;
  const removes = "Removes their transcripts and artifacts.";
  return {
    title,
    body: live > 0 ? `${live} still live; their agents are stopped. ${removes}` : removes,
  };
}

/** The agent of the folder's most recently active session that this browser can launch. */
function folderAgent(agents: LaunchAgent[], sessions: SessionInfo[]): string | undefined {
  const newestFirst = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);
  for (const s of newestFirst) {
    const agent = matchingAgent(agents, s);
    if (agent) return agent.id;
  }
  return undefined;
}

/** `Team · @reviewer` for a host, `Guest in @coder` for a guest, both joined for a session that is both. */
function teamLabel(s: SessionInfo): string {
  const parts: string[] = [];
  if (s.guests?.length) parts.push(`Team · ${s.guests.map((g) => `@${g.name}`).join(", ")}`);
  if (s.hosts?.length) parts.push(`Guest in ${s.hosts.map((h) => `@${h.name}`).join(", ")}`);
  return parts.join(" · ");
}

export const Sidebar = memo(function Sidebar({
  sessions,
  selectedId,
  seenAt,
  onSelectSession,
  onDeleteSessions,
  onCopySession,
  onTerminateSession,
  launchAgents,
  launchHostname,
  onLaunch,
  onContinueSession,
  onClearEnded,
}: SidebarProps) {
  const [hovered, setHovered] = useState<HoveredSession | null>(null);
  /** The pending close or row switch of the hover card. */
  const cardTimer = useRef<number | undefined>(undefined);
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => () => window.clearTimeout(cardTimer.current), []);

  /** Shows the card for a row at once, or after `delay` ms unless the pointer reaches the card. */
  const showCard = (next: HoveredSession | null, delay = 0) => {
    window.clearTimeout(cardTimer.current);
    if (delay === 0) setHovered(next);
    else cardTimer.current = window.setTimeout(() => setHovered(next), delay);
  };
  /** Keeps the card while the pointer is on it. */
  const holdCard = () => window.clearTimeout(cardTimer.current);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const target =
      nav.querySelector<HTMLElement>('.session-item[aria-current="page"]') ??
      nav.querySelector<HTMLElement>(".session-item") ??
      nav.querySelector<HTMLElement>("button:not(:disabled)");
    target?.focus();
    target?.scrollIntoView({ block: "nearest" });
  }, []);

  function onNavKeyDown(ev: React.KeyboardEvent<HTMLElement>) {
    // The folder agent list moves its own focus with the arrow keys.
    if (ev.defaultPrevented || ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp" && ev.key !== "Home" && ev.key !== "End") {
      return;
    }
    const nav = navRef.current;
    if (!nav) return;
    const items = [...nav.querySelectorAll<HTMLButtonElement>(".session-item")].filter(
      (el) => !el.closest("[inert]"),
    );
    if (items.length === 0) return;
    const activeEl = document.activeElement;
    const current = activeEl instanceof HTMLButtonElement ? items.indexOf(activeEl) : -1;
    let nextIndex: number;
    if (ev.key === "ArrowDown") {
      nextIndex = current < 0 ? 0 : (current + 1) % items.length;
    } else if (ev.key === "ArrowUp") {
      nextIndex = current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length;
    } else if (ev.key === "Home") {
      nextIndex = 0;
    } else {
      nextIndex = items.length - 1;
    }
    ev.preventDefault();
    items[nextIndex].focus();
    items[nextIndex].scrollIntoView({ block: "nearest" });
  }
  /** The destructive action that waits for confirmation in a popover. */
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const closeConfirm = useCallback(() => setConfirm(null), []);
  /** Opens the popover for a request, or closes it when its trigger is pressed again. */
  const ask = (request: ConfirmRequest) => {
    showCard(null);
    setConfirm((current) => (current?.key === request.key ? null : request));
  };
  const sort = useStoredValue(drawerSort);
  const collapsedKeys = useStoredValue(drawerCollapsed);
  const collapsed = useMemo(() => new Set(collapsedKeys), [collapsedKeys]);
  /** Snapshot `updatedAt` on drawer open so Recent rows do not jump while the user looks at them. */
  const [openedUpdatedAt] = useState(() => new Map(sessions.map((s) => [s.id, s.updatedAt])));

  const homeHost = useMemo(() => primaryHost(sessions), [sessions]);
  const groups = useMemo(
    () =>
      sort === "directory"
        ? groupSessionsByDirectory(sessions, homeHost)
        : groupSessionsByTime(sessions, undefined, openedUpdatedAt),
    [sessions, sort, homeHost, openedUpdatedAt],
  );

  const endedCount = useMemo(
    () => sessions.filter((s) => s.status === "ended" || s.status === "error").length,
    [sessions],
  );

  const hoveredSession =
    hovered && sessions.some((s) => s.id === hovered.session.id) ? hovered : null;

  const chooseSort = drawerSort.set;

  const toggleGroup = (key: string) => {
    const next = new Set(collapsed);
    if (!next.delete(key)) next.add(key);
    saveCollapsed(next);
  };

  const saveCollapsed = (next: Set<string>) => drawerCollapsed.set([...next]);

  /** Whether any group in the current view is open; then the header offers Collapse all. */
  const anyExpanded = groups.some((g) => !collapsed.has(g.key));

  const toggleAll = () => {
    const next = new Set(collapsed);
    for (const g of groups) {
      if (anyExpanded) next.add(g.key);
      else next.delete(g.key);
    }
    saveCollapsed(next);
  };

  const actionHandlers = {
    launchAgents,
    onCopy: onCopySession,
    onContinue: onContinueSession,
    onTerminate: onTerminateSession,
    onDelete: (id: string) => onDeleteSessions([id]),
    onConfirm: ask,
  };

  const renderRow = (s: SessionInfo) => {
    const active = s.id === selectedId;
    const unread = isSessionUnread(s, selectedId, seenAt);
    const finished = s.status === "ended";
    const agent = s.agentName ?? s.command;
    // Sorted by directory, the group heading already names the directory.
    const place =
      sort === "recent"
        ? `${splitDirectory(s.displayCwd).name}${remoteHost(s, homeHost) ? ` · ${s.hostname}` : ""}`
        : "";
    const team = teamLabel(s);

    return (
      <li
        key={s.id}
        onPointerEnter={(ev) => {
          if (confirm) return;
          const rect = ev.currentTarget.getBoundingClientRect();
          // While a card is open, wait a moment: the pointer may only be crossing toward it.
          const switching = hovered !== null && hovered.session.id !== s.id;
          showCard({ session: s, top: rect.top }, switching ? CARD_SWITCH_MS : 0);
        }}
        {...styled("session-row", sessionRowHost, styles.row, active && styles.rowActive)}
      >
        <button
          type="button"
          aria-current={active ? "page" : undefined}
          onClick={() => onSelectSession(s.id)}
          onFocus={(ev) => {
            const rect = ev.currentTarget.getBoundingClientRect();
            showCard({ session: s, top: rect.top });
          }}
          {...styled("session-item", styles.item)}
        >
          <PresenceDot status={s.status} unread={unread} />
          <span {...stylex.props(styles.text)}>
            <span {...stylex.props(styles.titleLine)}>
              <span
                title={agent}
                {...stylex.props(styles.agentLogo, (active || unread) && styles.agentLogoStrong)}
              >
                <AgentLogo agent={agent} size={12} />
              </span>
              <span
                {...stylex.props(
                  styles.title,
                  finished && styles.titleFinished,
                  (active || unread) && styles.titleStrong,
                )}
              >
                {s.title}
              </span>
            </span>
            {(place || team) && (
              <span {...stylex.props(styles.meta)}>
                {place && <span {...stylex.props(styles.metaPlace)}>{place}</span>}
                {place && team && <span {...stylex.props(styles.metaSep)}>{" · "}</span>}
                {team && (
                  <span title={team} {...stylex.props(styles.team)}>
                    <AppIcon name="team" size={12} />
                    <span {...stylex.props(styles.teamText)}>{team}</span>
                  </span>
                )}
              </span>
            )}
          </span>
          <span {...stylex.props(styles.age)}>{formatShortRelative(s.updatedAt)}</span>
        </button>
        <span {...stylex.props(styles.actions)}>
          <SessionActions session={s} budget={DRAWER_ACTION_BUDGET} {...actionHandlers} />
        </span>
        <span aria-hidden="true" {...stylex.props(styles.itemRing)} />
      </li>
    );
  };

  return (
    <>
      <nav
        ref={navRef}
        aria-label="Sessions"
        data-ui-spot="sessions-drawer"
        onKeyDown={onNavKeyDown}
        onPointerLeave={() => showCard(null, CARD_CLOSE_MS)}
        onBlur={(ev) => {
          const next = ev.relatedTarget;
          if (next instanceof Node && ev.currentTarget.contains(next)) return;
          // A click on the hover card moves focus to it; the card stays.
          if (next instanceof Element && next.closest(".session-card")) return;
          showCard(null);
        }}
        {...styled("sessions-nav", styles.drawer)}
      >
        <div {...stylex.props(styles.headerRow)}>
          <p {...stylex.props(styles.label)}>Sessions</p>
          {groups.length > 0 && (
            <button
              type="button"
              aria-label={anyExpanded ? "Collapse all" : "Expand all"}
              title={anyExpanded ? "Collapse all" : "Expand all"}
              onClick={toggleAll}
              {...styled("sessions-toggle-all", styles.segment, styles.toggleAll, focus.ring)}
            >
              <AppIcon name={anyExpanded ? "collapseAll" : "expandAll"} />
            </button>
          )}
          <fieldset aria-label="Order sessions" {...stylex.props(styles.segmented)}>
            {(
              [
                ["recent", "clock", "By recent activity"],
                ["directory", "folder", "By directory"],
              ] as const
            ).map(([value, icon, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={sort === value}
                aria-label={label}
                title={label}
                onClick={() => chooseSort(value)}
                {...styled(
                  "sessions-sort",
                  styles.segment,
                  sort === value && styles.segmentOn,
                  focus.ring,
                )}
              >
                <AppIcon name={icon} />
              </button>
            ))}
          </fieldset>
        </div>

        {sessions.length === 0 ? (
          <div {...stylex.props(styles.emptyHint)}>No sessions yet.</div>
        ) : (
          groups.map((group) => {
            const isCollapsed = collapsed.has(group.key);
            // A collapsed group still shows the sessions that wait for the user.
            const pinned = group.sessions.filter((s) => waitsForUser(s.status));
            const folded = group.sessions.filter((s) => !waitsForUser(s.status));
            // Groups share one host and directory; the server starts agents only on its own host.
            const first = group.sessions[0];
            const canLaunch =
              sort === "directory" && launchAgents.length > 0 && first.hostname === launchHostname;
            return (
              <section
                key={group.key}
                aria-label={group.title || group.label}
                {...stylex.props(styles.group)}
              >
                <h3 {...styled("session-group-heading", groupHeadingHost, styles.heading)}>
                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    title={group.title || undefined}
                    onClick={() => toggleGroup(group.key)}
                    {...styled("session-group-toggle", styles.folder, focus.ring)}
                  >
                    <span {...stylex.props(styles.chevron, !isCollapsed && styles.chevronOpen)}>
                      <AppIcon name="next" size={12} />
                    </span>
                    <span {...stylex.props(styles.folderName)}>{group.label}</span>
                    <span {...stylex.props(styles.folderPath)}>{group.detail}</span>
                    <span {...stylex.props(styles.count)}>{group.sessions.length}</span>
                  </button>
                  <span {...styled("session-group-actions", styles.groupActions)}>
                    {canLaunch && (
                      <FolderLaunch
                        agents={launchAgents}
                        agentId={folderAgent(launchAgents, group.sessions)}
                        label={group.label}
                        onLaunch={(agentId) => onLaunch(agentId, first.cwd)}
                        onLaunched={onSelectSession}
                      />
                    )}
                    <button
                      type="button"
                      aria-expanded={confirm?.key === `group:${group.key}`}
                      aria-label={`Delete ${group.sessions.length} sessions in ${group.label}`}
                      title={`Delete ${group.sessions.length} sessions`}
                      onClick={(ev) =>
                        ask({
                          key: `group:${group.key}`,
                          anchor: ev.currentTarget,
                          ...deleteGroupPrompt(group.label, group.sessions),
                          confirmLabel: "Delete",
                          onConfirm: () => onDeleteSessions(group.sessions.map((s) => s.id)),
                        })
                      }
                      {...styled("session-group-delete", styles.deleteBtn, focus.ring)}
                    >
                      <AppIcon name="trash" />
                    </button>
                  </span>
                </h3>
                <div
                  inert={isCollapsed}
                  {...styled("session-group-body", styles.fold, isCollapsed && styles.folded)}
                >
                  <ol {...stylex.props(styles.list, styles.nested)}>
                    {(isCollapsed ? folded : group.sessions).map(renderRow)}
                  </ol>
                </div>
                {isCollapsed && pinned.length > 0 && (
                  <ol {...stylex.props(styles.list, styles.nested)}>{pinned.map(renderRow)}</ol>
                )}
              </section>
            );
          })
        )}

        {endedCount > 0 && (
          <div {...stylex.props(styles.footer)}>
            <Button
              variant="ghost"
              size="small"
              aria-expanded={confirm?.key === "clear"}
              onClick={(ev) =>
                ask({
                  key: "clear",
                  anchor: ev.currentTarget,
                  title: `Clear ${endedCount} ended session${endedCount === 1 ? "" : "s"}?`,
                  body: "Removes their transcripts and artifacts. This cannot be undone.",
                  confirmLabel: "Clear",
                  onConfirm: onClearEnded,
                })
              }
            >
              <AppIcon name="trash" />
              Clear {endedCount} ended
            </Button>
          </div>
        )}
      </nav>
      {confirm && <ConfirmPopover request={confirm} onClose={closeConfirm} />}

      {hoveredSession && !confirm && (
        <SessionCard
          session={hoveredSession.session}
          top={hoveredSession.top}
          showHost={!!remoteHost(hoveredSession.session, homeHost)}
          onPointerEnter={holdCard}
          onPointerLeave={() => showCard(null, CARD_CLOSE_MS)}
        />
      )}
    </>
  );
});

const drawerIn = stylex.keyframes({
  from: { opacity: 0, transform: "translateX(-8px)" },
  to: { opacity: 1, transform: "translateX(0)" },
});

const styles = stylex.create({
  drawer: {
    position: "fixed",
    zIndex: layer.drawer,
    top: HEADER_HEIGHT,
    left: 0,
    display: { default: "flex", [when.print]: "none" },
    flexDirection: "column",
    width: `min(${sizes.sidebarWidth}, 86vw)`,
    height: `calc(100dvh - ${HEADER_HEIGHT})`,
    overflowY: "auto",
    overscrollBehavior: "contain",
    scrollbarWidth: "thin",
    paddingBlock: `${space.md} ${space.xl}`,
    paddingInline: space.sm,
    backgroundColor: theme.surface,
    borderInlineEndWidth: 1,
    borderInlineEndStyle: "solid",
    borderInlineEndColor: theme.border,
    boxShadow: theme.shadowOverlay,
    animationName: drawerIn,
    animationDuration: duration.fast,
    animationTimingFunction: "ease-out",
  },
  headerRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
    paddingInline: space.sm,
    marginBottom: space.xs,
  },
  label: {
    margin: 0,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.caps,
    textTransform: "uppercase",
  },
  /** Two icon toggles in one quiet track: recent activity or directory. */
  segmented: {
    display: "inline-flex",
    gap: space.xxs,
    margin: 0,
    padding: space.xxs,
    borderWidth: 0,
    borderRadius: radius.md,
    backgroundColor: theme.surfaceRaised,
  },
  segment: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: sizes.controlSmall,
    height: `calc(${sizes.controlSmall} - ${space.xs})`,
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: "transparent",
    color: { default: theme.textMuted, ":hover": theme.text },
    cursor: "pointer",
    transitionProperty: "background-color, color",
    transitionDuration: duration.fast,
  },
  /** Expand all / Collapse all: a lone icon button just left of the sort toggle. */
  toggleAll: {
    marginInlineStart: "auto",
  },
  segmentOn: {
    backgroundColor: theme.canvas,
    color: theme.text,
    boxShadow: `0 0 0 1px ${theme.border}`,
  },
  group: {
    display: "flex",
    flexDirection: "column",
  },
  /** A group heading: chevron, day or folder name, muted parent path, and session count. */
  /** The heading (disclosure pattern: a heading holding its toggle button) with the fold toggle and, on hover, the group's Delete button. */
  heading: {
    display: "flex",
    alignItems: "center",
    /** Tall enough for the Delete button, so showing it on hover does not shift the list. */
    minHeight: sizes.controlSmall,
    marginBottom: 0,
    marginTop: space.sm,
    fontSize: "inherit",
    borderRadius: radius.md,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceRaised },
  },
  folder: {
    flex: 1,
    minWidth: 0,
    display: "flex",
    alignItems: "baseline",
    gap: space.sm,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderWidth: 0,
    borderRadius: radius.md,
    backgroundColor: "transparent",
    color: theme.text,
    cursor: "pointer",
    fontFamily: "inherit",
    textAlign: "left",
  },
  chevron: {
    display: "inline-flex",
    alignSelf: "center",
    justifyContent: "center",
    width: 14,
    flexShrink: 0,
    color: theme.textMuted,
    transitionProperty: "transform",
    transitionDuration: duration.fast,
    transitionTimingFunction: "ease-out",
  },
  chevronOpen: {
    transform: "rotate(90deg)",
  },
  folderName: {
    flexShrink: 0,
    maxWidth: "60%",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
  },
  folderPath: {
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
  /** Hidden while the heading's actions show in its place; always shown on touch screens. */
  count: {
    display: {
      default: "inline",
      [stylex.when.ancestor(":hover", groupHeadingHost)]: "none",
      [stylex.when.ancestor(":has(:focus-visible)", groupHeadingHost)]: "none",
      [stylex.when.ancestor(GROUP_ACTION_IN_USE, groupHeadingHost)]: "none",
      [when.noHover]: "inline",
    },
    flexShrink: 0,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontVariantNumeric: "tabular-nums",
  },
  list: {
    margin: 0,
    padding: 0,
    listStyle: "none",
    display: "flex",
    flexDirection: "column",
    gap: space.xxs,
  },
  /** A group's sessions; grid rows animate between `1fr` and `0fr` to open and close it. */
  fold: {
    display: "grid",
    gridTemplateRows: "1fr",
    opacity: 1,
    transitionProperty: "grid-template-rows, opacity",
    transitionDuration: duration.slow,
    transitionTimingFunction: "ease-out",
  },
  folded: {
    gridTemplateRows: "0fr",
    opacity: 0,
  },
  /**
   * Sessions inside a group: indented so each status icon lines up with the group name, with a
   * thin guide line under the chevron.
   */
  nested: {
    minHeight: 0,
    overflow: "hidden",
    marginInlineStart: `calc(${space.sm} + 7px)`,
    paddingBlock: 3,
    paddingInlineStart: `calc(${space.sm} - 2px)`,
    paddingInlineEnd: 3,
    borderInlineStartWidth: 1,
    borderInlineStartStyle: "solid",
    borderInlineStartColor: theme.border,
  },
  footer: {
    display: "flex",
    gap: space.xs,
    marginTop: space.lg,
    paddingTop: space.sm,
    paddingInline: space.xs,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: theme.border,
  },
  emptyHint: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
    paddingInline: space.sm,
  },
  row: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    borderRadius: radius.md,
    // The action buttons inherit it, so they cover the row's end while shown.
    backgroundColor: {
      default: "transparent",
      ":hover": theme.surfaceRaised,
      ":has(:focus-visible)": theme.surfaceRaised,
      ':has([aria-expanded="true"])': theme.surfaceRaised,
    },
    transitionProperty: "background-color",
    transitionDuration: duration.fast,
  },
  /** The open session: a neutral filled row; its title is set in full text color. */
  rowActive: {
    backgroundColor: { default: theme.surfaceHover, ":hover": theme.surfaceHover },
  },
  item: {
    flex: 1,
    minWidth: 0,
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    textAlign: "left",
    backgroundColor: "transparent",
    borderWidth: 0,
    borderRadius: radius.md,
    paddingBlock: space.xs,
    paddingInlineStart: space.sm,
    // While the action buttons show over the row's end, the title ends before them.
    paddingInlineEnd: {
      default: space.sm,
      [stylex.when.ancestor(":hover", sessionRowHost)]: actionsWidth,
      [stylex.when.ancestor(":has(:focus-visible)", sessionRowHost)]: actionsWidth,
      [when.noHover]: space.sm,
    },
    color: theme.textBody,
    cursor: "pointer",
    outlineStyle: "none",
    fontFamily: "inherit",
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },
  /**
   * The focus ring of a focused row, drawn over the action buttons that cover the row's end. The
   * row's button draws none, since the buttons would hide part of it.
   */
  itemRing: {
    position: "absolute",
    inset: 0,
    pointerEvents: "none",
    borderRadius: radius.md,
    outlineStyle: "solid",
    outlineWidth: 2,
    outlineColor: theme.accentStrong,
    outlineOffset: -2,
    display: {
      default: "none",
      [stylex.when.ancestor(":has(> .session-item:focus-visible)", sessionRowHost)]: "block",
    },
  },
  text: {
    flex: 1,
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
  },
  /** The agent's logo, then the title. */
  titleLine: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    minWidth: 0,
  },
  title: {
    minWidth: 0,
    fontWeight: fontWeight.medium,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  titleFinished: {
    color: theme.textMuted,
  },
  titleStrong: {
    color: theme.text,
    fontWeight: fontWeight.semibold,
  },
  /**
   * A metadata line with a team chat: a row where the directory gives way first, so the team
   * label stays readable.
   */
  metaPlace: {
    flexShrink: 1000,
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "pre",
  },
  metaSep: {
    flexShrink: 0,
    whiteSpace: "pre",
  },
  /** A session's team chat in its metadata line, in the accent so linked sessions stand out. */
  team: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xxs,
    minWidth: 0,
    color: theme.accentStrong,
  },
  teamText: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  /** The second line, when there is one: the directory (sorted by time), then the team. */
  meta: {
    display: "flex",
    alignItems: "center",
    minWidth: 0,
    whiteSpace: "nowrap",
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
  },
  /** Muted beside the title; hover shows the agent's name. */
  agentLogo: {
    display: "inline-flex",
    flexShrink: 0,
    color: theme.textMuted,
  },
  agentLogoStrong: {
    color: theme.textBody,
  },
  /** Centered in the row, like the action buttons beside it. */
  /** Hidden under the action buttons while they show. */
  age: {
    display: {
      default: "inline",
      [stylex.when.ancestor(":hover", sessionRowHost)]: "none",
      [stylex.when.ancestor(":has(:focus-visible)", sessionRowHost)]: "none",
      [when.noHover]: "inline",
    },
    flexShrink: 0,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontVariantNumeric: "tabular-nums",
  },
  /**
   * Over the age at the row's end while the row is hovered, focused, or has a menu or confirmation
   * open, so the title has the row's width otherwise; in the row's flow on touch screens.
   */
  actions: {
    position: { default: "absolute", [when.noHover]: "static" },
    insetInlineEnd: 0,
    top: 0,
    bottom: 0,
    display: "inline-flex",
    alignItems: "center",
    flexShrink: 0,
    paddingInline: space.xxs,
    borderRadius: radius.md,
    backgroundColor: "inherit",
    opacity: {
      default: 0,
      [stylex.when.ancestor(":hover", sessionRowHost)]: 1,
      [stylex.when.ancestor(":has(:focus-visible)", sessionRowHost)]: 1,
      ':has([aria-expanded="true"])': 1,
      [when.noHover]: 1,
    },
    transitionProperty: "opacity",
    transitionDuration: duration.fast,
    transitionTimingFunction: "ease-out",
  },
  /** A heading's New session and Delete buttons, shown while it is hovered, focused, or in use. */
  groupActions: {
    display: {
      default: "none",
      [stylex.when.ancestor(":hover", groupHeadingHost)]: "inline-flex",
      [stylex.when.ancestor(":has(:focus-visible)", groupHeadingHost)]: "inline-flex",
      ':has([aria-expanded="true"], [aria-busy="true"])': "inline-flex",
      [when.noHover]: "inline-flex",
    },
    alignItems: "center",
    flexShrink: 0,
  },
  /** Raised while focused, so the session row under it does not cover the ring's lower edge. */
  deleteBtn: {
    position: "relative",
    zIndex: { default: null, ":focus-visible": 1 },
    flexShrink: 0,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: sizes.controlSmall,
    height: sizes.controlSmall,
    marginInlineEnd: space.xs,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: { default: "transparent", ":hover": theme.errorSurface },
    color: { default: theme.textMuted, ":hover": theme.error },
    cursor: "pointer",
    padding: 0,
  },
});
