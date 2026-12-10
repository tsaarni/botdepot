/** `FolderLaunch`, the drawer folder heading's New session button and its agent list. */
import * as stylex from "@stylexjs/stylex";
import { useCallback, useRef, useState } from "react";
import type { LaunchAgent } from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { focus } from "../style/focus.ts";
import { styled } from "../style/styled.ts";
import {
  fontSize,
  fontWeight,
  letterSpacing,
  radius,
  sizes,
  space,
  theme,
} from "../style/theme.stylex.ts";
import { usePendingTask } from "../use-pending-task.ts";
import { usePopoverDismiss } from "../use-popover-dismiss.ts";
import { AgentOptions } from "./agent-picker.tsx";
import { PickerPopover } from "./picker-popover.tsx";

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
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);
  const { busy, error, run, clearError } = usePendingTask();
  // A failed start keeps the list open, so the error has a place even with a single agent.
  const open = picking || error !== null;

  const close = useCallback(
    (returnFocus: boolean) => {
      setPicking(false);
      clearError();
      if (returnFocus) triggerRef.current?.focus();
    },
    [clearError],
  );
  usePopoverDismiss(open, rootRef, close);

  const pick = (id: string) =>
    run(
      () => onLaunch(id),
      (sessionId) => {
        setPicking(false);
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
          else setPicking(true);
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
          <p {...stylex.props(styles.heading)}>New session in {label}</p>
          <AgentOptions agents={agents} agentId={agentId} onPick={pick} />
          {error && (
            <p role="alert" {...stylex.props(styles.error)}>
              <AppIcon name="failed" size={14} />
              {error}
            </p>
          )}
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
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.caps,
    textTransform: "uppercase",
  },
  error: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    margin: 0,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    color: theme.error,
    fontSize: fontSize.sm,
  },
});
