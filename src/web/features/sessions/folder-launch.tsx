/** `FolderLaunch`, the drawer folder heading's New session button and its agent list. */

import * as stylex from "@stylexjs/stylex";
import type { LaunchAgent } from "../../../protocol/ws-ui.ts";
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { InlineError } from "../../base/controls/inline-error.tsx";
import { looks } from "../../base/controls/looks.ts";
import { PickerPopover, usePicker } from "../../base/controls/picker-popover.tsx";
import { usePendingTask } from "../../base/controls/use-pending-task.ts";
import { focus } from "../../base/style/focus.ts";
import { styled } from "../../base/style/styled.ts";
import { radius, sizes, space, theme } from "../../base/style/theme.stylex.ts";
import { AgentOptions } from "../../ui/components/agent-picker.tsx";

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
  const { open, setOpen, close, rootRef, triggerRef } = usePicker(clearError, error !== null);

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
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-busy={busy}
        aria-label={`New session in ${label}`}
        title="New session"
        onClick={() => {
          if (open) close(false);
          else if (agents.length === 1) pick(agents[0].id);
          else setOpen(true);
        }}
        {...styled("session-group-launch", styles.trigger, open && styles.triggerOpen, focus.ring)}
      >
        <AppIcon name={busy ? "running" : "add"} />
      </button>
      {open && (
        <PickerPopover
          name="folder-launch-menu"
          label={`New session in ${label}`}
          placement="below-end"
          fit
        >
          <p {...stylex.props(looks.caps, looks.truncate, styles.heading)}>
            New session in {label}
          </p>
          <AgentOptions agents={agents} agentId={agentId} onPick={pick} />
          {error && <InlineError style={styles.error}>{error}</InlineError>}
        </PickerPopover>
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
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: sizes.controlSmall,
    height: sizes.controlSmall,
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
    color: { default: theme.textMuted, ":hover": theme.text },
    cursor: "pointer",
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
