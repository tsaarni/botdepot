/** Foldable sessions drawer: sessions by recent activity or by directory, hover details, and cleanup. */
import * as stylex from "@stylexjs/stylex";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { SessionInfo } from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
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
import { SessionCard } from "./session-card.tsx";
import { SessionStatusIcon } from "./session-status-icon.tsx";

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

interface HoveredSession {
  session: SessionInfo;
  top: number;
}

const SORT_KEY = "botdepot:drawer-sort";
const COLLAPSED_KEY = "botdepot:drawer-collapsed";

function loadSort(): DrawerSort {
  try {
    return localStorage.getItem(SORT_KEY) === "directory" ? "directory" : "recent";
  } catch {
    return "recent";
  }
}

function loadCollapsed(): Set<string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(parsed) ? parsed.filter((k) => typeof k === "string") : []);
  } catch {
    return new Set();
  }
}

/** Whether a session waits for the user, so it stays visible inside a collapsed group. */
function needsUser(session: SessionInfo): boolean {
  return session.status === "waiting_permission" || session.status === "waiting_input";
}

/** The confirmation text for deleting a group, naming how many sessions are still live. */
function deleteGroupPrompt(label: string, sessions: SessionInfo[]): string {
  const n = sessions.length;
  const live = sessions.filter((s) => s.status !== "ended" && s.status !== "error").length;
  const what = `${n} session${n === 1 ? "" : "s"}`;
  return live > 0
    ? `Delete ${what} in ${label}? ${live} still live.`
    : `Delete ${what} in ${label}?`;
}

function persist(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota / private mode errors.
  }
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
  const navRef = useRef<HTMLElement>(null);

  // Move focus to the active (or first) session when the drawer opens for instant ↑/↓ + Enter switching.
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
  /** The session whose Delete was pressed and now waits for confirmation beside its row. */
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  /** The group under the pointer or focus, which shows its Delete button. */
  const [hoveredGroup, setHoveredGroup] = useState<string | null>(null);
  /** The group whose Delete was pressed and now waits for confirmation in its heading. */
  const [confirmingGroup, setConfirmingGroup] = useState<string | null>(null);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [sort, setSort] = useState<DrawerSort>(loadSort);
  const [collapsed, setCollapsed] = useState<Set<string>>(loadCollapsed);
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

  const chooseSort = (next: DrawerSort) => {
    setSort(next);
    persist(SORT_KEY, next);
  };

  const toggleGroup = (key: string) => {
    const next = new Set(collapsed);
    if (!next.delete(key)) next.add(key);
    saveCollapsed(next);
  };

  const saveCollapsed = (next: Set<string>) => {
    setCollapsed(next);
    persist(COLLAPSED_KEY, JSON.stringify([...next]));
  };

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

    if (confirmingId === s.id) {
      return (
        <li
          key={s.id}
          onKeyDown={(ev) => {
            if (ev.key === "Escape") {
              ev.preventDefault();
              ev.stopPropagation();
              setConfirmingId(null);
            }
          }}
          {...styled("session-confirm", styles.confirm)}
        >
          <AppIcon name="trash" />
          <span {...stylex.props(styles.confirmText)}>Delete “{s.title}”?</span>
          <Button
            variant="danger"
            size="small"
            onClick={() => {
              setConfirmingId(null);
              onDeleteSessions([s.id]);
            }}
          >
            Delete
          </Button>
          <Button variant="ghost" size="small" autoFocus onClick={() => setConfirmingId(null)}>
            Cancel
          </Button>
        </li>
      );
    }

    return (
      <li
        key={s.id}
        onMouseEnter={(ev) => {
          const rect = ev.currentTarget.getBoundingClientRect();
          setHovered({ session: s, top: rect.top });
        }}
        {...styled("session-row", styles.row, active && styles.rowActive)}
      >
        <button
          type="button"
          aria-current={active ? "page" : undefined}
          onClick={() => onSelectSession(s.id)}
          onFocus={(ev) => {
            const rect = ev.currentTarget.getBoundingClientRect();
            setHovered({ session: s, top: rect.top });
          }}
          {...styled("session-item", styles.item, focus.ring, styles.insetRing)}
        >
          <SessionStatusIcon status={s.status} unread={unread} />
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
            {sort === "recent" && (
              <span {...stylex.props(styles.meta)}>
                {splitDirectory(s.displayCwd).name}
                {remoteHost(s, homeHost) ? ` · ${s.hostname}` : ""}
              </span>
            )}
          </span>
          {!isHovered && (
            <span {...stylex.props(styles.age)}>{formatShortRelative(s.updatedAt)}</span>
          )}
        </button>

        {isHovered && s.features?.canFork && !s.awaitingAgent && (
          <IconAction
            icon="branch"
            label={`Copy session ${s.title}`}
            className="session-copy-button"
            onClick={() => onCopySession(s.id)}
          />
        )}
        {isHovered &&
          (isLive ? (
            <span {...stylex.props(styles.rowEndAction)}>
              <IconAction
                icon="terminate"
                label={`Terminate agent of ${s.title}`}
                className="session-terminate-button"
                onClick={() => onTerminateSession(s.id)}
              />
            </span>
          ) : (
            <button
              type="button"
              aria-label={`Delete session ${s.title}`}
              title="Delete session"
              onClick={(ev) => {
                ev.stopPropagation();
                setHovered(null);
                setConfirmingId(s.id);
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
        onMouseLeave={() => setHovered(null)}
        onBlur={(ev) => {
          if (ev.relatedTarget instanceof Node && ev.currentTarget.contains(ev.relatedTarget)) {
            return;
          }
          setHovered(null);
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
            return (
              <section
                key={group.key}
                aria-label={group.title || group.label}
                {...stylex.props(styles.group)}
              >
                {confirmingGroup === group.key ? (
                  <div {...styled("session-group-confirm", styles.confirm, styles.groupConfirm)}>
                    <AppIcon name="trash" />
                    <span {...stylex.props(styles.groupConfirmText)}>
                      {deleteGroupPrompt(group.label, group.sessions)}
                    </span>
                    <Button
                      variant="danger"
                      size="small"
                      onClick={() => {
                        setConfirmingGroup(null);
                        onDeleteSessions(group.sessions.map((s) => s.id));
                      }}
                    >
                      Delete
                    </Button>
                    <Button variant="ghost" size="small" onClick={() => setConfirmingGroup(null)}>
                      Cancel
                    </Button>
                  </div>
                ) : (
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
                      {hoveredGroup !== group.key && (
                        <span {...stylex.props(styles.count)}>{group.sessions.length}</span>
                      )}
                    </button>
                    {hoveredGroup === group.key && (
                      <button
                        type="button"
                        aria-label={`Delete ${group.sessions.length} sessions in ${group.label}`}
                        title={`Delete ${group.sessions.length} sessions`}
                        onClick={() => {
                          setHoveredGroup(null);
                          setConfirmingGroup(group.key);
                        }}
                        {...styled("session-group-delete", styles.deleteBtn, focus.ring)}
                      >
                        <AppIcon name="trash" />
                      </button>
                    )}
                  </h3>
                )}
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
            {confirmingClear ? (
              <>
                <Button
                  variant="danger"
                  size="small"
                  onClick={() => {
                    setConfirmingClear(false);
                    onClearEnded();
                  }}
                >
                  Clear {endedCount}
                </Button>
                <Button variant="ghost" size="small" onClick={() => setConfirmingClear(false)}>
                  Cancel
                </Button>
              </>
            ) : (
              <Button variant="ghost" size="small" onClick={() => setConfirmingClear(true)}>
                <AppIcon name="trash" />
                Clear {endedCount} ended
              </Button>
            )}
          </div>
        )}
      </nav>

      {hoveredSession && (
        <SessionCard
          session={hoveredSession.session}
          top={hoveredSession.top}
          showHost={!!remoteHost(hoveredSession.session, homeHost)}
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
  /** A group's confirmation: the question on one line, its buttons right-aligned below. */
  groupConfirm: {
    flexWrap: "wrap",
    justifyContent: "flex-end",
    marginTop: space.sm,
    lineHeight: lineHeight.snug,
  },
  groupConfirmText: {
    flexBasis: `calc(100% - 14px - ${space.xs})`,
    minWidth: 0,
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
  row: {
    display: "flex",
    alignItems: "center",
    borderRadius: radius.md,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceRaised },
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
  confirm: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.errorBorder,
    borderRadius: radius.md,
    backgroundColor: theme.errorSurface,
    color: theme.error,
    fontSize: fontSize.xs,
  },
  confirmText: {
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
});
