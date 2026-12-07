/** Foldable sessions drawer: sessions by recent activity or by directory, hover details, and cleanup. */
import * as stylex from "@stylexjs/stylex";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SessionInfo } from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { ConfirmPopover, type ConfirmRequest } from "../controls/confirm-popover.tsx";
import { IconAction } from "../controls/icon-action.tsx";
import { formatShortRelative, isSessionUnread, type SeenMap } from "../seen-sessions.ts";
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
import { SessionAvatar } from "./session-avatar.tsx";
import { SessionCard } from "./session-card.tsx";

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

/** Whether a session waits for the user, so it stays visible inside a collapsed group. */
function needsUser(session: SessionInfo): boolean {
  return session.status === "waiting_permission" || session.status === "waiting_input";
}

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
    if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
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
  /** The group under the pointer or focus, which shows its Delete button. */
  const [hoveredGroup, setHoveredGroup] = useState<string | null>(null);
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

  const renderRow = (s: SessionInfo) => {
    const active = s.id === selectedId;
    const isHovered = hoveredSession?.session.id === s.id;
    const unread = isSessionUnread(s, selectedId, seenAt);
    const isLive = s.status !== "ended" && s.status !== "error";
    const finished = s.status === "ended";

    // A row whose action waits for confirmation keeps its buttons, so the popover has its anchor.
    const showActions = isHovered || confirm?.key.endsWith(`:${s.id}`);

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
        {...styled("session-row", styles.row, active && styles.rowActive)}
      >
        <button
          type="button"
          aria-current={active ? "page" : undefined}
          onClick={() => onSelectSession(s.id)}
          onFocus={(ev) => {
            const rect = ev.currentTarget.getBoundingClientRect();
            showCard({ session: s, top: rect.top });
          }}
          {...styled("session-item", styles.item, focus.ring, styles.insetRing)}
        >
          <SessionAvatar sessionId={s.id} size={20} status={s.status} unread={unread} />
          <span {...stylex.props(styles.text)}>
            <span
              {...stylex.props(
                styles.title,
                finished && styles.titleFinished,
                (active || unread) && styles.titleStrong,
              )}
            >
              {s.title}
            </span>
            {(sort === "recent" || teamLabel(s)) && (
              <span {...stylex.props(styles.meta, Boolean(teamLabel(s)) && styles.metaTeam)}>
                {sort === "recent" && (
                  <span {...stylex.props(styles.metaPlace)}>
                    {splitDirectory(s.displayCwd).name}
                    {remoteHost(s, homeHost) ? ` · ${s.hostname}` : ""}
                  </span>
                )}
                {sort === "recent" && teamLabel(s) && (
                  <span {...stylex.props(styles.metaSep)}>{" · "}</span>
                )}
                {teamLabel(s) && (
                  <span title={teamLabel(s)} {...stylex.props(styles.team)}>
                    <AppIcon name="team" size={12} />
                    <span {...stylex.props(styles.teamText)}>{teamLabel(s)}</span>
                  </span>
                )}
              </span>
            )}
          </span>
          {!showActions && (
            <span {...stylex.props(styles.age)}>{formatShortRelative(s.updatedAt)}</span>
          )}
        </button>

        {showActions && s.features?.canFork && !s.awaitingAgent && (
          <IconAction
            icon="branch"
            label={`Copy session ${s.title}`}
            className="session-copy-button"
            onClick={() => onCopySession(s.id)}
          />
        )}
        {showActions &&
          (isLive ? (
            <span {...stylex.props(styles.rowEndAction)}>
              <IconAction
                icon="terminate"
                label={`Terminate agent of ${s.title}`}
                className="session-terminate-button"
                onClick={(ev) =>
                  ask({
                    key: `terminate:${s.id}`,
                    anchor: ev.currentTarget,
                    title: `Terminate ${s.agentName ?? s.command}?`,
                    body: "Keeps the transcript, so you can continue later.",
                    confirmLabel: "Terminate",
                    onConfirm: () => onTerminateSession(s.id),
                  })
                }
              />
            </span>
          ) : (
            <button
              type="button"
              aria-label={`Delete session ${s.title}`}
              title="Delete session"
              onClick={(ev) => {
                ev.stopPropagation();
                ask({
                  key: `delete:${s.id}`,
                  anchor: ev.currentTarget,
                  title: `Delete “${s.title}”?`,
                  body: "Removes its transcript and artifacts. This cannot be undone.",
                  confirmLabel: "Delete",
                  onConfirm: () => onDeleteSessions([s.id]),
                });
              }}
              {...styled("session-delete", styles.deleteBtn, focus.ring, styles.insetRing)}
            >
              <AppIcon name="trash" />
            </button>
          ))}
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
          setHoveredGroup(null);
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
            const pinned = group.sessions.filter(needsUser);
            const folded = group.sessions.filter((s) => !needsUser(s));
            const groupActions =
              hoveredGroup === group.key || confirm?.key === `group:${group.key}`;
            return (
              <section
                key={group.key}
                aria-label={group.title || group.label}
                {...stylex.props(styles.group)}
              >
                <h3
                  onMouseEnter={() => setHoveredGroup(group.key)}
                  onMouseLeave={() => setHoveredGroup(null)}
                  onFocus={() => setHoveredGroup(group.key)}
                  {...styled("session-group-heading", styles.heading)}
                >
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
                    {!groupActions && (
                      <span {...stylex.props(styles.count)}>{group.sessions.length}</span>
                    )}
                  </button>
                  {groupActions && (
                    <button
                      type="button"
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
                  )}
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
  count: {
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
  /** Presence dots ring in the row's background, which hover and the open session change. */
  row: {
    display: "flex",
    alignItems: "center",
    borderRadius: radius.md,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceRaised },
    "--presence-ring": { default: theme.surface, ":hover": theme.surfaceRaised },
    transitionProperty: "background-color",
    transitionDuration: duration.fast,
  },
  /** The open session: a neutral filled row; its title is set in full text color. */
  rowActive: {
    backgroundColor: { default: theme.surfaceHover, ":hover": theme.surfaceHover },
    "--presence-ring": theme.surfaceHover,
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
    paddingInline: space.sm,
    color: theme.textBody,
    cursor: "pointer",
    fontFamily: "inherit",
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },
  insetRing: {
    outlineOffset: { default: null, ":focus-visible": -2 },
  },
  text: {
    flex: 1,
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
  },
  title: {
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
   * A metadata line with a team chat: a row where the directory gives way first (when the row's
   * actions appear on hover), so the team label stays readable.
   */
  metaTeam: {
    display: "flex",
    alignItems: "center",
    minWidth: 0,
  },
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
  meta: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
  },
  age: {
    flexShrink: 0,
    alignSelf: "flex-start",
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.relaxed,
    fontVariantNumeric: "tabular-nums",
  },
  rowEndAction: {
    flexShrink: 0,
    display: "inline-flex",
    marginInlineEnd: space.xs,
  },
  deleteBtn: {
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
