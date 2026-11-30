/**
 * The composer's place when a session has no agent: what happened, then the start screen's two
 * ways to start the agent again: launch it on the server host, or run the attach command.
 */
import * as stylex from "@stylexjs/stylex";
import { useId, useState } from "react";
import { AppIcon, type AppIconName } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { Tabs } from "../controls/tabs.tsx";
import {
  START_METHOD_TABS,
  type StartMethod,
  saveStartMethod,
  storedStartMethod,
} from "../start-method.ts";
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

export interface ContinuePanelProps {
  /** The agent failed rather than ended. */
  failed: boolean;
  /** A copy that no agent has run yet. */
  awaitingAgent: boolean;
  /** The terminal command that continues the session. */
  command: string;
  /** The session's directory, where the agent starts. */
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

/** Status, and the launch form or terminal command that starts the agent again. */
export function ContinuePanel({
  failed,
  awaitingAgent,
  command,
  displayCwd,
  launchAgentName,
  onLaunch,
}: ContinuePanelProps) {
  const titleId = useId();
  const [method, setMethod] = useState<StartMethod>(storedStartMethod);
  const text = panelText(failed, awaitingAgent);

  const terminalPanel = (
    <div {...stylex.props(styles.panel)}>
      <p {...stylex.props(styles.lead)}>
        Run in a terminal on the session's host; the agent connects to this server.
      </p>
      <CommandLine command={command} />
    </div>
  );

  return (
    <section aria-labelledby={titleId} {...styled("continue-session", styles.root)}>
      <div>
        <h2 id={titleId} {...stylex.props(styles.caps, failed && styles.capsFailed)}>
          <AppIcon name={text.icon} size={14} />
          {text.title}
        </h2>
        <p {...stylex.props(styles.lead)}>{text.detail}</p>
      </div>
      {launchAgentName && onLaunch ? (
        <Tabs
          label="How to start the agent"
          tabs={START_METHOD_TABS}
          selected={method}
          onSelect={(next) => {
            setMethod(next);
            saveStartMethod(next);
          }}
        >
          {method === "server" ? (
            <LaunchPanel agentName={launchAgentName} displayCwd={displayCwd} onLaunch={onLaunch} />
          ) : (
            terminalPanel
          )}
        </Tabs>
      ) : (
        terminalPanel
      )}
    </section>
  );
}

interface LaunchPanelProps {
  agentName: string;
  displayCwd: string;
  onLaunch: () => Promise<unknown>;
}

/** The session's agent and directory, fixed, with the Launch button as on the start screen. */
function LaunchPanel({ agentName, displayCwd, onLaunch }: LaunchPanelProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const launch = () => {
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
    <div {...stylex.props(styles.panel)}>
      <p {...stylex.props(styles.lead)}>
        The server starts <strong {...stylex.props(styles.strong)}>{agentName}</strong> in the
        session's directory.
      </p>
      <div {...stylex.props(styles.row)}>
        <div title={displayCwd} {...stylex.props(styles.dir)}>
          <AppIcon name="folder" size={14} />
          <code {...stylex.props(styles.dirText)}>{displayCwd}</code>
        </div>
        <Button variant="primary" disabled={busy} onClick={launch}>
          <AppIcon name={busy ? "running" : "launch"} size={14} />
          Launch
        </Button>
      </div>
      {error && (
        <p role="alert" {...stylex.props(styles.error)}>
          <AppIcon name="failed" size={14} />
          {error}
        </p>
      )}
    </div>
  );
}

const styles = stylex.create({
  root: {
    display: "flex",
    flexDirection: "column",
    gap: space.md,
    paddingBlock: space.lg,
    paddingInline: space.lg,
  },
  caps: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    margin: 0,
    marginBottom: space.xs,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.caps,
    textTransform: "uppercase",
  },
  capsFailed: {
    color: theme.error,
  },
  panel: {
    display: "flex",
    flexDirection: "column",
    gap: space.md,
  },
  lead: {
    margin: 0,
    color: theme.textMuted,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },
  strong: {
    color: theme.textBody,
    fontWeight: fontWeight.medium,
  },
  row: {
    display: "flex",
    gap: space.sm,
  },
  dir: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    flex: 1,
    minWidth: 0,
    minHeight: sizes.control,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
    backgroundColor: theme.surface,
    color: theme.textMuted,
  },
  dirText: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: theme.textBody,
    fontFamily: theme.mono,
    fontSize: fontSize.sm,
  },
  error: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    margin: 0,
    color: theme.error,
    fontSize: fontSize.sm,
  },
});
