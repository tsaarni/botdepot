/** The start screen: launch or attach an agent, and the most recent sessions to return to. */
import * as stylex from "@stylexjs/stylex";
import { memo, useEffect, useRef, useState } from "react";
import type { ConnectInfo, LaunchAgent, SessionInfo } from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { IconAction } from "../controls/icon-action.tsx";
import { Tabs } from "../controls/tabs.tsx";
import { matchingAgent } from "../matching-agent.ts";
import { recentDirs } from "../recent-dirs.ts";
import { formatShortRelative, isSessionUnread, type SeenMap } from "../seen-sessions.ts";
import {
  START_METHOD_TABS,
  type StartMethod,
  saveStartMethod,
  storedStartMethod,
} from "../start-method.ts";
import { focus } from "../style/focus.ts";
import { styled } from "../style/styled.ts";
import {
  fontSize,
  fontWeight,
  letterSpacing,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
} from "../style/theme.stylex.ts";
import { AttachPanel } from "./attach-panel.tsx";
import { LaunchForm } from "./launch-form.tsx";
import { Logo } from "./logo.tsx";
import { formatStatus, SessionStatusIcon } from "./session-status-icon.tsx";

/** How many sessions the start screen lists; the drawer lists all of them. */
const RECENT_LIMIT = 6;
/** How many earlier session directories the launch form offers. */
const RECENT_DIR_LIMIT = 5;
const noop = () => {};

export interface StartScreenProps {
  sessions: SessionInfo[];
  seenAt: SeenMap;
  /** Agents this browser may launch; empty hides the launch form. */
  launchAgents: LaunchAgent[];
  /** The server host, whose earlier session directories the launch form offers. */
  launchHostname?: string;
  onLaunch: (agentId: string, cwd: string) => Promise<string>;
  onSelectSession: (id: string) => void;
  /** Delete one or more sessions. */
  onDeleteSessions: (ids: string[]) => void;
  /** End a live session's agent and keep the session. */
  onTerminateSession: (id: string) => void;
  /** Restart an ended session's configured agent in its directory, staying on the start screen. */
  onContinueSession: (id: string) => Promise<string>;
  /** The server lets the web UI start agents; off hides the launch section. */
  launchEnabled: boolean;
  onOpenSettings: () => void;
  /** How agents run by hand attach; set once the server has sent it. */
  connectInfo?: ConnectInfo;
}

/** The page shown when no session is open. */
export const StartScreen = memo(function StartScreen({
  sessions,
  seenAt,
  launchAgents,
  launchHostname,
  onLaunch,
  onSelectSession,
  onDeleteSessions,
  onTerminateSession,
  onContinueSession,
  launchEnabled,
  onOpenSettings,
  connectInfo,
}: StartScreenProps) {
  const [startingIds, setStartingIds] = useState<ReadonlySet<string>>(() => new Set());
  /** The session whose Delete was pressed and now waits for confirmation in place. */
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // On the start screen, ArrowDown/ArrowUp jumps directly into Recent sessions when focus is
  // outside the launch form, tabs, or any open overlay.
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
      if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
      if (
        document.querySelector(
          '.sessions-nav, [role="dialog"], [role="listbox"], .file-drawer[data-expanded="true"]',
        )
      ) {
        return;
      }
      if (
        ev.target instanceof Element &&
        ev.target.closest('form, input, textarea, select, [role="tablist"], .recent-sessions-list')
      ) {
        return;
      }
      const list = listRef.current;
      if (!list) return;
      const items = [...list.querySelectorAll<HTMLButtonElement>(".recent-session")];
      if (items.length === 0) return;
      ev.preventDefault();
      const target = ev.key === "ArrowDown" ? items[0] : items[items.length - 1];
      target.focus();
      target.scrollIntoView({ block: "nearest" });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  const [agentId, setAgentId] = useState<string | undefined>(undefined);
  const [tab, setTab] = useState<StartMethod>(storedStartMethod);
  const selectTab = (next: StartMethod) => {
    setTab(next);
    saveStartMethod(next);
  };
  const agent = launchAgents.find((a) => a.id === agentId) ?? launchAgents[0];
  const recent = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, RECENT_LIMIT);

  function handleContinue(id: string) {
    setStartingIds((prev) => new Set(prev).add(id));
    onContinueSession(id)
      .catch(() => {})
      .finally(() => {
        setStartingIds((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      });
  }

  const serverPanel = (
    <div {...styled("launch-panel", styles.panel)}>
      <p {...stylex.props(styles.panelLead)}>
        The server starts the agent
        {launchHostname ? (
          <>
            {" "}
            on <code {...stylex.props(styles.host)}>{launchHostname}</code>
          </>
        ) : null}
        .
      </p>
      {agent ? (
        <LaunchForm
          agents={launchAgents}
          agentId={agent.id}
          onAgentChange={setAgentId}
          recentDirs={recentDirs(sessions, launchHostname, RECENT_DIR_LIMIT)}
          onLaunch={onLaunch}
          onLaunched={onSelectSession}
        />
      ) : (
        <p {...styled("settings-tip", styles.tip)}>
          <AppIcon name="tip" size={16} />
          <span>
            Add agents in{" "}
            <button
              type="button"
              onClick={onOpenSettings}
              {...stylex.props(styles.tipLink, focus.ring)}
            >
              Settings
            </button>{" "}
            to start them here.
          </span>
        </p>
      )}
    </div>
  );

  const terminalPanel = (
    <div {...styled("attach-section", styles.panel)}>
      <p {...stylex.props(styles.panelLead)}>
        Run in your project directory; the agent connects to this server.
      </p>
      <AttachPanel agent={agent} connectInfo={connectInfo} />
    </div>
  );

  return (
    <div {...styled("start-screen", styles.page)}>
      <div {...stylex.props(styles.column)}>
        <div {...styled("start-brand", styles.brand)}>
          <Logo style={styles.logo} />
          <h1 {...stylex.props(styles.wordmark)}>botdepot</h1>
          <span {...stylex.props(styles.brandEnd)}>
            <Button variant="ghost" size="small" onClick={onOpenSettings}>
              <AppIcon name="preferences" />
              Settings
            </Button>
          </span>
        </div>

        <p {...styled("start-manual-hint", styles.manualHint)}>
          New to BotDepot? Ask any agent about its UI, shortcuts, or settings.
        </p>

        {recent.length > 0 && (
          <section aria-labelledby="recent-sessions" {...stylex.props(styles.section)}>
            <h2 id="recent-sessions" {...stylex.props(styles.caps)}>
              Recent sessions
            </h2>
            <ul
              ref={listRef}
              onKeyDown={(ev) => {
                if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
                if (
                  ev.key !== "ArrowDown" &&
                  ev.key !== "ArrowUp" &&
                  ev.key !== "Home" &&
                  ev.key !== "End"
                ) {
                  return;
                }
                const items = [
                  ...ev.currentTarget.querySelectorAll<HTMLButtonElement>(".recent-session"),
                ];
                if (items.length === 0) return;
                const activeEl = document.activeElement;
                const current =
                  activeEl instanceof HTMLButtonElement ? items.indexOf(activeEl) : -1;
                let nextIndex: number;
                if (ev.key === "ArrowDown") {
                  nextIndex = current < 0 ? 0 : (current + 1) % items.length;
                } else if (ev.key === "ArrowUp") {
                  nextIndex =
                    current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length;
                } else if (ev.key === "Home") {
                  nextIndex = 0;
                } else {
                  nextIndex = items.length - 1;
                }
                ev.preventDefault();
                items[nextIndex].focus();
                items[nextIndex].scrollIntoView({ block: "nearest" });
              }}
              {...styled("recent-sessions-list", styles.list)}
            >
              {recent.map((s) => {
                if (confirmingId === s.id) {
                  return (
                    <li
                      key={s.id}
                      onKeyDown={(ev) => {
                        if (ev.key === "Escape") {
                          ev.preventDefault();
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
                      <Button
                        variant="ghost"
                        size="small"
                        autoFocus
                        onClick={() => setConfirmingId(null)}
                      >
                        Cancel
                      </Button>
                    </li>
                  );
                }

                const unread = isSessionUnread(s, null, seenAt);
                const isLive = s.status !== "ended" && s.status !== "error";
                const launchAgent = isLive ? undefined : matchingAgent(launchAgents, s);
                return (
                  <li key={s.id} {...styled("recent-session-item", styles.item)}>
                    <button
                      type="button"
                      onClick={() => onSelectSession(s.id)}
                      {...styled("recent-session", styles.row, focus.ring, styles.insetRing)}
                    >
                      <SessionStatusIcon status={s.status} unread={unread} size={16} />
                      <span {...stylex.props(styles.rowBody)}>
                        <span {...stylex.props(styles.rowTitle, unread && styles.rowTitleUnread)}>
                          {s.title}
                        </span>
                        <span {...stylex.props(styles.rowMeta)}>
                          {s.status === "idle"
                            ? (s.agentName ?? s.command)
                            : formatStatus(s.status)}
                          {" · "}
                          <code {...stylex.props(styles.rowCwd)}>{s.displayCwd}</code>
                        </span>
                      </span>
                      <span {...stylex.props(styles.rowAge)}>
                        {formatShortRelative(s.updatedAt)}
                      </span>
                    </button>
                    <span {...stylex.props(styles.rowActions)}>
                      {isLive ? (
                        <IconAction
                          icon="terminate"
                          label={`Terminate agent of ${s.title}`}
                          className="session-terminate-button"
                          onClick={() => onTerminateSession(s.id)}
                        />
                      ) : (
                        <>
                          {launchAgent ? (
                            <IconAction
                              icon="launch"
                              label={
                                s.awaitingAgent
                                  ? `Start ${launchAgent.name} for ${s.title}`
                                  : `Continue ${s.title} with ${launchAgent.name}`
                              }
                              className="session-launch-button"
                              disabled={startingIds.has(s.id)}
                              onClick={() => handleContinue(s.id)}
                            />
                          ) : (
                            <IconAction
                              icon="launch"
                              label="Attach from terminal to continue"
                              className="session-launch-button"
                              disabled
                              onClick={noop}
                            />
                          )}
                          <button
                            type="button"
                            aria-label={`Delete session ${s.title}`}
                            title="Delete session"
                            onClick={() => setConfirmingId(s.id)}
                            {...styled("session-delete", styles.deleteBtn, focus.ring)}
                          >
                            <AppIcon name="trash" />
                          </button>
                        </>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        <section aria-labelledby="new-session" {...stylex.props(styles.section)}>
          <h2 id="new-session" {...stylex.props(styles.caps)}>
            New session
          </h2>
          {launchEnabled ? (
            <Tabs
              label="How to start the agent"
              tabs={START_METHOD_TABS}
              selected={tab}
              onSelect={selectTab}
            >
              {tab === "server" ? serverPanel : terminalPanel}
            </Tabs>
          ) : (
            terminalPanel
          )}
        </section>
      </div>
    </div>
  );
});

const styles = stylex.create({
  page: {
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
    display: "flex",
    justifyContent: "center",
    paddingBlock: `${space.xl4} ${space.xl3}`,
    paddingInline: space.xl2,
  },
  column: {
    width: "100%",
    maxWidth: sizes.textWidth,
  },
  brand: {
    display: "flex",
    alignItems: "center",
    gap: space.md,
    marginBottom: space.sm,
  },
  logo: {
    display: "block",
    width: "auto",
    height: space.xl4,
  },
  brandEnd: {
    marginInlineStart: "auto",
  },
  tip: {
    display: "flex",
    alignItems: "flex-start",
    gap: space.sm,
    margin: 0,
    paddingBlock: space.md,
    paddingInline: space.lg,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.accentBorder,
    borderRadius: radius.lg,
    backgroundColor: theme.accentSurface,
    color: theme.textBody,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },
  tipLink: {
    padding: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: theme.accentStrong,
    fontFamily: "inherit",
    fontSize: "inherit",
    fontWeight: fontWeight.semibold,
    textDecorationLine: { default: "none", ":hover": "underline" },
    cursor: "pointer",
  },
  wordmark: {
    margin: 0,
    color: theme.text,
    fontSize: fontSize.xxl,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.tight,
    lineHeight: lineHeight.tight,
  },
  section: {
    marginBottom: space.xl2,
  },
  manualHint: {
    margin: 0,
    marginBottom: space.xl2,
    color: theme.textMuted,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },
  panel: {
    display: "flex",
    flexDirection: "column",
    gap: space.md,
  },
  panelLead: {
    margin: 0,
    color: theme.textMuted,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },
  host: {
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    color: theme.textBody,
  },
  caps: {
    margin: 0,
    marginBottom: space.sm,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.caps,
    textTransform: "uppercase",
  },
  list: {
    margin: 0,
    padding: 0,
    listStyle: "none",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.lg,
  },
  item: {
    display: "flex",
    alignItems: "center",
    borderTopLeftRadius: { default: 0, ":first-child": radius.lg },
    borderTopRightRadius: { default: 0, ":first-child": radius.lg },
    borderBottomLeftRadius: { default: 0, ":last-child": radius.lg },
    borderBottomRightRadius: { default: 0, ":last-child": radius.lg },
    borderBottomWidth: { default: 1, ":last-child": 0 },
    borderBottomStyle: "solid",
    borderBottomColor: theme.border,
    backgroundColor: { default: theme.surface, ":hover": theme.surfaceRaised },
  },
  row: {
    display: "flex",
    alignItems: "center",
    gap: space.md,
    flex: 1,
    minWidth: 0,
    paddingTop: space.sm,
    paddingBottom: space.sm,
    paddingInlineStart: space.lg,
    paddingInlineEnd: space.sm,
    borderWidth: 0,
    borderRadius: radius.md,
    backgroundColor: "transparent",
    color: theme.textBody,
    fontFamily: "inherit",
    fontSize: fontSize.sm,
    textAlign: "left",
    cursor: "pointer",
  },
  insetRing: {
    outlineOffset: { default: null, ":focus-visible": -3 },
  },
  rowBody: {
    display: "flex",
    flexDirection: "column",
    gap: space.xxs,
    flex: 1,
    minWidth: 0,
  },
  rowActions: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: space.xxs,
    minWidth: `calc(${sizes.controlSmall} * 2 + ${space.xxs})`,
    flexShrink: 0,
    marginInlineEnd: space.md,
  },
  deleteBtn: {
    flexShrink: 0,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: sizes.controlSmall,
    height: sizes.controlSmall,
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: { default: "transparent", ":hover": theme.errorSurface },
    color: { default: theme.textMuted, ":hover": theme.error },
    cursor: "pointer",
  },
  confirm: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    paddingBlock: space.sm,
    paddingInline: space.lg,
    borderBottomWidth: { default: 1, ":last-child": 0 },
    borderBottomStyle: "solid",
    borderBottomColor: theme.border,
    backgroundColor: theme.errorSurface,
    color: theme.error,
    fontSize: fontSize.sm,
  },
  confirmText: {
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  rowTitle: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: theme.text,
    fontWeight: fontWeight.medium,
  },
  rowTitleUnread: {
    fontWeight: fontWeight.semibold,
  },
  rowAge: {
    flexShrink: 0,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontVariantNumeric: "tabular-nums",
  },
  rowMeta: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
  rowCwd: {
    fontFamily: theme.mono,
  },
});
