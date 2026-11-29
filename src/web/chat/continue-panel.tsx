/**
 * The composer's place when a session has no agent: what happened, a button that launches the
 * agent on the server host, and the terminal command that attaches one instead.
 */
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { AppIcon, type AppIconName } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { styled } from "../style/styled.ts";
import {
  fontSize,
  fontWeight,
  letterSpacing,
  lineHeight,
  radius,
  space,
  theme,
} from "../style/theme.stylex.ts";
import { CommandLine } from "./command-line.tsx";

export interface ContinuePanelProps {
  /** The agent failed rather than ended. */
  failed: boolean;
  /** A copy that no agent has run yet. */
  awaitingAgent: boolean;
  /** The terminal command that continues the session. */
  command: string;
  /** The session's directory, shown beside the launch button. */
  displayCwd: string;
  /** The configured agent that runs the session's command, when this browser may launch it. */
  launchAgentName?: string;
  /** Resolves once the server has started the agent; rejects with why it did not. */
  onLaunch?: () => Promise<unknown>;
}

interface PanelText {
  icon: AppIconName;
  title: string;
  detail: string;
}

function panelText(failed: boolean, awaitingAgent: boolean): PanelText {
  if (awaitingAgent) {
    return {
      icon: "branch",
      title: "No agent yet",
      detail: "Its agent starts from a fork of the copied conversation.",
    };
  }
  if (failed) {
    return {
      icon: "failed",
      title: "Session failed",
      detail: "Start the agent again to continue the conversation.",
    };
  }
  return {
    icon: "plug",
    title: "Session ended",
    detail: "The agent picks up where the conversation left off.",
  };
}

/** Status, the launch action, and the terminal command for a session without an agent. */
export function ContinuePanel({
  failed,
  awaitingAgent,
  command,
  displayCwd,
  launchAgentName,
  onLaunch,
}: ContinuePanelProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const text = panelText(failed, awaitingAgent);
  const canLaunch = Boolean(launchAgentName && onLaunch);

  const launch = () => {
    if (!onLaunch) return;
    setBusy(true);
    setError(null);
    onLaunch().then(
      () => setBusy(false),
      (err: unknown) => {
        setBusy(false);
        setError(err instanceof Error ? err.message : String(err));
      },
    );
  };

  return (
    <section aria-label={text.title} {...styled("continue-session", styles.panel)}>
      <div {...stylex.props(styles.header)}>
        <span aria-hidden="true" {...stylex.props(styles.mark, failed && styles.markFailed)}>
          <AppIcon name={text.icon} size={16} />
        </span>
        <div {...stylex.props(styles.headerText)}>
          <h2 {...stylex.props(styles.title)}>{text.title}</h2>
          <p {...stylex.props(styles.detail)}>{text.detail}</p>
        </div>
      </div>

      {canLaunch && (
        <div {...stylex.props(styles.launchRow)}>
          <Button variant="primary" disabled={busy} onClick={launch}>
            <AppIcon name={busy ? "running" : "launch"} size={14} />
            Launch {launchAgentName}
          </Button>
          <code title="The agent's directory" {...stylex.props(styles.cwd)}>
            {displayCwd}
          </code>
        </div>
      )}
      {error && (
        <p role="alert" {...stylex.props(styles.error)}>
          <AppIcon name="failed" size={14} />
          {error}
        </p>
      )}

      <div {...stylex.props(styles.terminal)}>
        <span {...stylex.props(styles.caps)}>
          {canLaunch ? "Or from a terminal" : "Continue from a terminal"}
        </span>
        <CommandLine command={command} />
      </div>
    </section>
  );
}

const styles = stylex.create({
  panel: {
    display: "flex",
    flexDirection: "column",
    gap: space.lg,
    paddingBlock: space.lg,
    paddingInline: space.lg,
  },
  header: {
    display: "flex",
    alignItems: "flex-start",
    gap: space.md,
  },
  mark: {
    display: "inline-grid",
    placeItems: "center",
    flexShrink: 0,
    width: space.xl2,
    height: space.xl2,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.accentBorder,
    borderRadius: radius.md,
    backgroundColor: theme.accentSurface,
    color: theme.accentStrong,
  },
  markFailed: {
    borderColor: theme.errorBorder,
    backgroundColor: theme.errorSurface,
    color: theme.error,
  },
  headerText: {
    minWidth: 0,
  },
  title: {
    margin: 0,
    color: theme.text,
    fontSize: fontSize.base,
    fontWeight: fontWeight.semibold,
    lineHeight: lineHeight.tight,
  },
  detail: {
    marginBlock: `${space.xxs} 0`,
    color: theme.textMuted,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },
  launchRow: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.md,
  },
  cwd: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: theme.textMuted,
    fontFamily: theme.mono,
    fontSize: fontSize.sm,
  },
  error: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    margin: 0,
    color: theme.error,
    fontSize: fontSize.sm,
  },
  terminal: {
    display: "flex",
    flexDirection: "column",
    gap: space.sm,
  },
  caps: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.caps,
    textTransform: "uppercase",
  },
});
