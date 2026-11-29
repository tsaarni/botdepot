/** The start screen: launch or attach an agent, and the most recent sessions to return to. */
import * as stylex from "@stylexjs/stylex";
import { memo } from "react";
import type { LaunchAgent, SessionInfo } from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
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
  onLaunch: (agentId: string, cwd: string) => Promise<string>;
  onSelectSession: (id: string) => void;
}

/** The page shown when no session is open. */
export const StartScreen = memo(function StartScreen({
  sessions,
  seenAt,
  launchAgents,
  onLaunch,
  onSelectSession,
}: StartScreenProps) {
  const canLaunch = launchAgents.length > 0;
  const recent = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, RECENT_LIMIT);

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
            <LaunchForm agents={launchAgents} onLaunch={onLaunch} onLaunched={onSelectSession} />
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
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => onSelectSession(s.id)}
                      {...styled("recent-session", styles.row, focus.ring)}
                    >
                      <SessionStatusIcon status={s.status} unread={unread} size={16} />
                      <span {...stylex.props(styles.rowTitle, unread && styles.rowTitleUnread)}>
                        {s.title}
                      </span>
                      <span {...stylex.props(styles.rowAge)}>
                        {formatShortRelative(s.updatedAt)}
                      </span>
                      <span {...stylex.props(styles.rowMeta)}>
                        {s.status === "idle" ? (s.agentName ?? s.command) : formatStatus(s.status)}
                        {" · "}
                        <code {...stylex.props(styles.rowCwd)}>{s.displayCwd}</code>
                      </span>
                    </button>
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
  row: {
    display: "grid",
    gridTemplateColumns: "auto minmax(0, 1fr) auto",
    alignItems: "center",
    columnGap: space.md,
    rowGap: space.xxs,
    width: "100%",
    paddingBlock: space.sm,
    paddingInline: space.lg,
    borderWidth: 0,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: theme.border,
    backgroundColor: { default: theme.surface, ":hover": theme.surfaceRaised },
    color: theme.textBody,
    fontFamily: "inherit",
    fontSize: fontSize.sm,
    textAlign: "left",
    cursor: "pointer",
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
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontVariantNumeric: "tabular-nums",
  },
  rowMeta: {
    gridColumn: "2 / 4",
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
