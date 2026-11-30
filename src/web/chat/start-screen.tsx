/** The start screen: launch or attach an agent, and the most recent sessions to return to. */
import * as stylex from "@stylexjs/stylex";
import { memo, useState } from "react";
import type { LaunchAgent, SessionInfo } from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { IconAction } from "../controls/icon-action.tsx";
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
import { CommandLine } from "./command-line.tsx";
import { LaunchForm } from "./launch-form.tsx";
import { formatStatus, SessionStatusIcon } from "./session-status-icon.tsx";

/** How many sessions the start screen lists; the drawer lists all of them. */
const RECENT_LIMIT = 6;
/** How many earlier session directories the launch form offers. */
const RECENT_DIR_LIMIT = 5;
const noop = () => {};

const attachSteps = [
  { text: "Attach an agent in your project directory:", command: "botdepot attach -- <acp agent>" },
  {
    text: "Or try the built-in mock agent:",
    command: "pnpm attach -- node tests/mock-agent/mock-agent.ts",
  },
];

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
}: StartScreenProps) {
  const [startingIds, setStartingIds] = useState<ReadonlySet<string>>(() => new Set());
  const canLaunch = launchAgents.length > 0;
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

  return (
    <div {...styled("start-screen", styles.page)}>
      <div {...stylex.props(styles.column)}>
        <div aria-hidden="true" {...stylex.props(styles.mark)}>
          <AppIcon name="bot" size={24} />
        </div>
        <h1 {...stylex.props(styles.heading)}>
          {canLaunch ? "Start a coding agent" : "Attach a coding agent"}
        </h1>
        <p {...stylex.props(styles.lead)}>
          {canLaunch
            ? "Launch an agent in a project directory, or attach one from your terminal."
            : "Run an ACP agent from your terminal."}{" "}
          Its session shows up here, and you can follow it from any browser.
        </p>

        {canLaunch && (
          <>
            <LaunchForm
              agents={launchAgents}
              recentDirs={recentDirs(sessions, launchHostname, RECENT_DIR_LIMIT)}
              onLaunch={onLaunch}
              onLaunched={onSelectSession}
            />
            <h2 {...stylex.props(styles.caps, styles.attachHeading)}>Or attach from a terminal</h2>
          </>
        )}
        <ol {...stylex.props(styles.steps)}>
          {attachSteps.map((step, idx) => (
            <li key={step.command} {...stylex.props(styles.step)}>
              <span aria-hidden="true" {...stylex.props(styles.stepNumber)}>
                {idx + 1}
              </span>
              <div {...stylex.props(styles.stepBody)}>
                <p {...stylex.props(styles.stepText)}>{step.text}</p>
                <CommandLine command={step.command} />
              </div>
            </li>
          ))}
        </ol>

        {recent.length > 0 && (
          <section aria-labelledby="recent-sessions" {...stylex.props(styles.recent)}>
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
  mark: {
    display: "inline-grid",
    placeItems: "center",
    width: space.xl3,
    height: space.xl3,
    marginBottom: space.lg,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.accentBorder,
    borderRadius: radius.lg,
    backgroundColor: theme.accentSurface,
    color: theme.accentStrong,
  },
  heading: {
    margin: 0,
    marginBottom: space.sm,
    color: theme.text,
    fontSize: fontSize.xxl,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.tight,
    lineHeight: lineHeight.tight,
  },
  lead: {
    margin: 0,
    marginBottom: space.xl,
    color: theme.textMuted,
    fontSize: fontSize.base,
    lineHeight: lineHeight.normal,
  },
  attachHeading: {
    marginTop: space.xl2,
    marginBottom: space.md,
  },
  steps: {
    margin: 0,
    padding: 0,
    listStyle: "none",
    display: "flex",
    flexDirection: "column",
    gap: space.lg,
  },
  step: {
    display: "flex",
    alignItems: "baseline",
    gap: space.md,
  },
  stepNumber: {
    display: "grid",
    placeItems: "center",
    flexShrink: 0,
    width: space.xl,
    height: space.xl,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.borderControl,
    borderRadius: radius.full,
    color: theme.textBody,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
  },
  stepBody: {
    flex: 1,
    minWidth: 0,
  },
  stepText: {
    marginBlock: `0 ${space.sm}`,
    color: theme.textBody,
    fontSize: fontSize.sm,
  },
  recent: {
    marginTop: space.xl3,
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
    borderBottomWidth: 1,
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
