/** `FolderLaunch`, the drawer folder heading's New session button and its agent list. */

import * as stylex from "@stylexjs/stylex";
import type { LaunchAgent } from "../../../protocol/ws-ui.ts";
import { looks } from "../../base/style/looks.ts";
import { space, theme } from "../../base/style/theme.stylex.ts";
import { usePendingTask } from "../../base/use-pending-task.ts";
import { IconButton } from "../../ui/icon-button.tsx";
import { InlineError } from "../../ui/inline-error.tsx";
import { InlinePopover, useInlinePopover } from "../../ui/inline-popover.tsx";
import { AgentOptions } from "../../views/session/agent-picker.tsx";

export interface FolderLaunchProps {
  agents: LaunchAgent[];
  /** The agent the list selects first, so `Enter` starts it. */
  agentId: string | undefined;
  /** The folder's name, for labels. */
  label: string;
  /** Start `agentId` in the folder; resolves with the new session's id. */
  onLaunch: (agentId: string) => Promise<string>;
  onLaunched: (sessionId: string) => void;
}

/**
 * A `+` button that starts an agent in the folder: the only agent at once, or the one picked from
 * the agent list when there are several. A failed start shows its error in the list.
 */
export function FolderLaunch({ agents, agentId, label, onLaunch, onLaunched }: FolderLaunchProps) {
  const { busy, error, run, clearError } = usePendingTask();
  // A failed start keeps the list open, so the error has a place even with a single agent.
  const { open, setOpen, close, rootRef, triggerRef } = useInlinePopover(
    clearError,
    error !== null,
  );

  const pick = (id: string) =>
    run(
      () => onLaunch(id),
      (sessionId) => {
        setOpen(false);
        onLaunched(sessionId);
      },
    );

  return (
    <div ref={rootRef} {...stylex.props(styles.root)}>
      <IconButton
        ref={triggerRef}
        icon={busy ? "running" : "add"}
        label={`New session in ${label}`}
        title="New session"
        onClick={() => {
          if (open) close(false);
          else if (agents.length === 1) pick(agents[0].id);
          else setOpen(true);
        }}
        aria-haspopup="dialog"
        expanded={open}
        aria-busy={busy}
        className="session-group-launch"
        style={[styles.trigger, open && styles.triggerOpen]}
      />
      {open && (
        <InlinePopover
          className="folder-launch-menu"
          label={`New session in ${label}`}
          placement="below-end"
          fit
        >
          <p {...stylex.props(looks.caps, looks.truncate, styles.heading)}>
            New session in {label}
          </p>
          <AgentOptions agents={agents} agentId={agentId} onChange={pick} />
          {error && <InlineError style={styles.error}>{error}</InlineError>}
        </InlinePopover>
      )}
    </div>
  );
}

const styles = stylex.create({
  root: {
    position: "relative",
    flexShrink: 0,
    display: "inline-flex",
  },
  trigger: {
    position: "relative",
    zIndex: { default: null, ":focus-visible": 1 },
  },
  triggerOpen: {
    backgroundColor: theme.surfaceHover,
    color: theme.text,
  },
  /** Uppercase like other menu headings, aligned with the agent names after their logos. */
  heading: {
    margin: 0,
    paddingBlock: `${space.xs} ${space.sm}`,
    paddingInlineStart: `calc(${space.sm} + 14px + ${space.sm})`,
    paddingInlineEnd: space.sm,
  },
  error: {
    paddingBlock: space.xs,
    paddingInline: space.sm,
  },
});
