/**
 * `ContinueCard`, the composer's place when a session has no agent: one Dock card row that says
 * what happened and launches the agent again, with the terminal command in the launch menu.
 */
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import type { AppIconName } from "../controls/app-icon.tsx";
import { AppIcon } from "../controls/app-icon.tsx";
import { KeyHints } from "../controls/key-hints.tsx";
import { SplitButton } from "../controls/split-button.tsx";
import { fontSize, lineHeight, space, theme } from "../style/theme.stylex.ts";
import { useRequestKeys } from "../use-request-keys.ts";
import { CommandLine } from "./command-line.tsx";
import { DockCard, type DockCardTone } from "./dock-card.tsx";

export interface ContinueCardProps {
  /** The agent failed rather than ended. */
  failed: boolean;
  /** A copy that no agent has run yet. */
  awaitingAgent: boolean;
  /** The terminal command that continues the session. */
  command: string;
  /** The agent that ran the session, when it said its name. */
  agentName?: string;
  /** The session's directory as the server shows it, and its absolute path for the tooltip. */
  displayCwd: string;
  cwd: string;
  /** The configured agent that runs the session's command, when this browser may launch it. */
  launchAgentName?: string;
  /** Resolves once the server has started the agent; rejects with why it did not. */
  onLaunch?: () => Promise<unknown>;
}

interface CardState {
  tone: DockCardTone;
  icon: AppIconName;
  title: string;
}

function cardState(failed: boolean, awaitingAgent: boolean): CardState {
  if (awaitingAgent) return { tone: "accent", icon: "branch", title: "No agent yet" };
  if (failed) return { tone: "error", icon: "failed", title: "Session failed" };
  return { tone: "quiet", icon: "plug", title: "Session ended" };
}

/** What happened, and Launch (Enter) with the terminal command in its menu, or the command alone. */
export function ContinueCard({
  failed,
  awaitingAgent,
  command,
  agentName,
  displayCwd,
  cwd,
  launchAgentName,
  onLaunch,
}: ContinueCardProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showCommand, setShowCommand] = useState(false);
  const state = cardState(failed, awaitingAgent);
  const canLaunch = Boolean(launchAgentName && onLaunch);

  function launch() {
    if (!onLaunch || busy) return;
    setBusy(true);
    setError(null);
    onLaunch().then(
      () => setBusy(false),
      (err: unknown) => {
        setBusy(false);
        setError(err instanceof Error ? err.message : String(err));
      },
    );
  }

  function copyCommand() {
    setShowCommand(true);
    // Plain HTTP on a network address has no clipboard; the command line shown is the fallback.
    void navigator.clipboard?.writeText(command).catch(() => {});
  }

  useRequestKeys(
    "launch",
    (action) => {
      if (action.type === "accept") launch();
    },
    canLaunch && !busy,
  );

  const context = !canLaunch ? (
    "Run on the session's host to continue"
  ) : awaitingAgent ? (
    "Starts from a fork of this conversation"
  ) : (
    <span title={cwd}>{[agentName, displayCwd].filter(Boolean).join(" · ")}</span>
  );

  return (
    <DockCard
      name="continue-card"
      request
      last
      tone={state.tone}
      icon={state.icon}
      title={state.title}
      context={context}
      aside={
        canLaunch && (
          <>
            <KeyHints hints={[["Enter", failed ? "try again" : "launch"]]} />
            <SplitButton
              variant="primary"
              align="end"
              disabled={busy}
              onClick={launch}
              menuLabel="More ways to continue"
              items={[
                {
                  id: "launch",
                  label: "Launch on the server host",
                  detail: `Starts ${launchAgentName} in ${displayCwd}`,
                  onSelect: launch,
                },
                {
                  id: "copy",
                  label: "Copy terminal command",
                  detail: command,
                  onSelect: copyCommand,
                },
              ]}
            >
              <AppIcon name={busy ? "running" : "launch"} />
              {failed ? "Try again" : `Launch ${launchAgentName}`}
            </SplitButton>
          </>
        )
      }
    >
      {(!canLaunch || showCommand || error) && (
        <>
          {(!canLaunch || showCommand) && <CommandLine command={command} />}
          {error && (
            <p role="alert" {...stylex.props(styles.error)}>
              <AppIcon name="failed" />
              {error}
            </p>
          )}
        </>
      )}
    </DockCard>
  );
}

const styles = stylex.create({
  error: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    margin: 0,
    color: theme.error,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },
});
