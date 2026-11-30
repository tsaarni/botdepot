/** The start screen: launch or attach an agent, and the most recent sessions to return to. */
import * as stylex from "@stylexjs/stylex";
import { memo, useState } from "react";
import type { ConnectInfo, LaunchAgent, SessionInfo } from "../../protocol/ws-ui.ts";
import logoUrl from "../assets/logo.svg";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { IconAction } from "../controls/icon-action.tsx";
import { Tabs } from "../controls/tabs.tsx";
import { matchingAgent } from "../matching-agent.ts";
import { recentDirs } from "../recent-dirs.ts";
import { formatShortRelative, isSessionUnread, type SeenMap } from "../seen-sessions.ts";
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
import { formatStatus, SessionStatusIcon } from "./session-status-icon.tsx";

/** How many sessions the start screen lists; the drawer lists all of them. */
const RECENT_LIMIT = 6;
/** How many earlier session directories the launch form offers. */
const RECENT_DIR_LIMIT = 5;
const noop = () => {};

type NewSessionTab = "server" | "terminal";

/** A browser that starts sessions one way usually keeps doing so, so the tab is remembered. */
const TAB_STORAGE_KEY = "botdepot.newSessionTab";
const NEW_SESSION_TABS = [
  { id: "server", label: "On the server host" },
  { id: "terminal", label: "From a terminal" },
] as const;

function storedTab(): NewSessionTab {
  try {
    return localStorage.getItem(TAB_STORAGE_KEY) === "terminal" ? "terminal" : "server";
  } catch {
    return "server";
  }
}

export interface StartScreenProps {
  sessions: SessionInfo[];
  seenAt: SeenMap;
  /** Agents this browser may launch; empty hides the launch form. */
  launchAgents: LaunchAgent[];
  /** The server host, whose earlier session directories the launch form offers. */
  launchHostname?: string;
  onLaunch: (agentId: string, cwd: string) => Promise<string>;
  onSelectSession: (id: string) => void;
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
  onTerminateSession,
  onContinueSession,
  launchEnabled,
  onOpenSettings,
  connectInfo,
}: StartScreenProps) {
  const [startingIds, setStartingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [agentId, setAgentId] = useState<string | undefined>(undefined);
  const [tab, setTab] = useState<NewSessionTab>(storedTab);
  const selectTab = (next: NewSessionTab) => {
    setTab(next);
    try {
      localStorage.setItem(TAB_STORAGE_KEY, next);
    } catch {
      // The choice is only a convenience.
    }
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
          <img src={logoUrl} alt="" {...stylex.props(styles.logo)} />
          <h1 {...stylex.props(styles.wordmark)}>botdepot</h1>
          <span {...stylex.props(styles.brandEnd)}>
            <Button variant="ghost" size="small" onClick={onOpenSettings}>
              <AppIcon name="preferences" />
              Settings
            </Button>
          </span>
        </div>

        {recent.length > 0 && (
          <section aria-labelledby="recent-sessions" {...stylex.props(styles.section)}>
            <h2 id="recent-sessions" {...stylex.props(styles.caps)}>
              Recent sessions
            </h2>
            <ul {...stylex.props(styles.list)}>
              {recent.map((s) => {
                const unread = isSessionUnread(s, null, seenAt);
                const isLive = s.status !== "ended" && s.status !== "error";
                const launchAgent = isLive ? undefined : matchingAgent(launchAgents, s);
                return (
                  <li key={s.id} {...styled("recent-session-item", styles.item)}>
                    <button
                      type="button"
                      onClick={() => onSelectSession(s.id)}
                      {...styled("recent-session", styles.row, focus.ring)}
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
                    <span {...stylex.props(styles.rowAction)}>
                      {isLive ? (
                        <IconAction
                          icon="terminate"
                          label={`Terminate agent of ${s.title}`}
                          className="session-terminate-button"
                          onClick={() => onTerminateSession(s.id)}
                        />
                      ) : launchAgent ? (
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
              tabs={NEW_SESSION_TABS}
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
    marginBottom: space.xl2,
  },
  logo: {
    display: "block",
    width: "auto",
    height: space.xl3,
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
    overflow: "hidden",
  },
  item: {
    display: "flex",
    alignItems: "center",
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
    backgroundColor: "transparent",
    color: theme.textBody,
    fontFamily: "inherit",
    fontSize: fontSize.sm,
    textAlign: "left",
    cursor: "pointer",
  },
  rowBody: {
    display: "flex",
    flexDirection: "column",
    gap: space.xxs,
    flex: 1,
    minWidth: 0,
  },
  rowAction: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: sizes.controlSmall,
    flexShrink: 0,
    marginInlineEnd: space.md,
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
