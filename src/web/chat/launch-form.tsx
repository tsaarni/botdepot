/** The start screen's launch form: pick an agent and a directory, and the server starts it. */
import * as stylex from "@stylexjs/stylex";
import { useId, useState } from "react";
import type { LaunchAgent } from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import type { RecentDir } from "../recent-dirs.ts";
import { styled } from "../style/styled.ts";
import { fontSize, fontWeight, radius, space, theme } from "../style/theme.stylex.ts";
import { DirectoryInput } from "./directory-input.tsx";

export interface LaunchFormProps {
  agents: LaunchAgent[];
  /** The selected agent's id; the start screen owns it to show the matching attach command. */
  agentId: string;
  onAgentChange: (agentId: string) => void;
  /** Directories of earlier sessions on the server host, newest first. */
  recentDirs: RecentDir[];
  /** Start `agentId` in `cwd`; resolves with the new session's id. */
  onLaunch: (agentId: string, cwd: string) => Promise<string>;
  onLaunched: (sessionId: string) => void;
}

/** Agent choice, directory field with completion, and the Launch button. */
export function LaunchForm({
  agents,
  agentId,
  onAgentChange,
  recentDirs,
  onLaunch,
  onLaunched,
}: LaunchFormProps) {
  // Until the user edits the field, it follows the newest recent directory, since sessions can
  // arrive after the form mounts.
  const [editedDir, setDir] = useState<string | null>(null);
  const dir = editedDir ?? defaultDir(recentDirs);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirId = useId();
  const agent = agents.find((a) => a.id === agentId);

  const launch = () => {
    if (!agent || busy) return;
    setBusy(true);
    setError(null);
    onLaunch(agent.id, dir).then(
      (sessionId) => {
        setBusy(false);
        onLaunched(sessionId);
      },
      (err: unknown) => {
        setBusy(false);
        setError(err instanceof Error ? err.message : String(err));
      },
    );
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        launch();
      }}
      {...styled("launch-form", styles.form)}
    >
      <fieldset {...stylex.props(styles.fieldset)}>
        <legend {...stylex.props(styles.label)}>Agent</legend>
        <div {...stylex.props(styles.agents)}>
          {agents.map((a) => (
            <label
              key={a.id}
              title={[a.command, ...a.args].join(" ")}
              {...stylex.props(styles.agent, a.id === agent?.id && styles.agentSelected)}
            >
              <input
                type="radio"
                name="launch-agent"
                value={a.id}
                checked={a.id === agent?.id}
                onChange={() => onAgentChange(a.id)}
                {...stylex.props(styles.radio)}
              />
              {a.id === agent?.id && <AppIcon name="check" size={14} />}
              {a.name}
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <label htmlFor={dirId} {...stylex.props(styles.label)}>
          Directory
        </label>
        <div {...stylex.props(styles.row)}>
          <div {...stylex.props(styles.grow)}>
            <DirectoryInput
              id={dirId}
              value={dir}
              onChange={setDir}
              onSubmit={launch}
              recent={recentDirs}
            />
          </div>
          <Button type="submit" variant="primary" disabled={busy}>
            <AppIcon name={busy ? "running" : "launch"} size={14} />
            Launch
          </Button>
        </div>
      </div>

      {error && (
        <p role="alert" {...stylex.props(styles.error)}>
          <AppIcon name="failed" size={14} />
          {error}
        </p>
      )}
    </form>
  );
}

/** The newest recent directory with a trailing `/`, or `~/` when there is none. */
function defaultDir(recentDirs: readonly RecentDir[]): string {
  const newest = recentDirs[0];
  return newest ? `${newest.displayCwd.replace(/\/$/, "")}/` : "~/";
}

const styles = stylex.create({
  form: {
    display: "flex",
    flexDirection: "column",
    gap: space.lg,
  },
  fieldset: {
    margin: 0,
    padding: 0,
    borderWidth: 0,
  },
  label: {
    display: "block",
    padding: 0,
    marginBottom: space.xs,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
  },
  agents: {
    display: "flex",
    flexWrap: "wrap",
    gap: space.sm,
  },
  agent: {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    paddingBlock: space.xs,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.borderControl,
    borderRadius: radius.full,
    color: { default: theme.textBody, ":hover": theme.text },
    fontSize: fontSize.sm,
    cursor: "pointer",
    ":has(:focus-visible)": {
      outlineWidth: 2,
      outlineStyle: "solid",
      outlineColor: theme.accent,
      outlineOffset: 2,
    },
  },
  agentSelected: {
    borderColor: theme.accentBorder,
    backgroundColor: theme.accentSurface,
    color: theme.accentStrong,
  },
  radio: {
    position: "absolute",
    inset: 0,
    margin: 0,
    opacity: 0,
    cursor: "pointer",
  },
  row: {
    display: "flex",
    gap: space.sm,
  },
  grow: {
    flex: 1,
    minWidth: 0,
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
