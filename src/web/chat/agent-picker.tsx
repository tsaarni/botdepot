/** `AgentPicker`, the start screen's dropdown of agents to start, and `AgentOptions`, its list. */
import * as stylex from "@stylexjs/stylex";
import { type KeyboardEvent, useCallback, useLayoutEffect, useRef, useState } from "react";
import type { LaunchAgent } from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { focus } from "../style/focus.ts";
import { styled } from "../style/styled.ts";
import { duration, fontSize, radius, sizes, space, theme } from "../style/theme.stylex.ts";
import { usePopoverDismiss } from "../use-popover-dismiss.ts";
import { AgentLogo } from "./agent-logo.tsx";
import { PickerPopover } from "./picker-popover.tsx";

/** A button naming the selected agent that opens a list of `agents`; launch and attach both use the choice. */
export function AgentPicker({
  agents,
  agentId,
  onChange,
}: {
  agents: LaunchAgent[];
  agentId: string;
  onChange: (agentId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const agent = agents.find((a) => a.id === agentId) ?? agents[0];

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }, []);
  usePopoverDismiss(open, rootRef, close);

  const pick = (id: string) => {
    onChange(id);
    close(true);
  };

  return (
    <div ref={rootRef} {...styled("agent-picker", styles.root)}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Agent: ${agent?.name ?? ""}`}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
          }
        }}
        {...stylex.props(styles.trigger, focus.ring, open && styles.triggerOpen)}
      >
        <span aria-hidden="true" {...stylex.props(styles.logo)}>
          <AgentLogo agent={agent?.name} />
        </span>
        <span {...stylex.props(styles.name)}>{agent?.name}</span>
        <span aria-hidden="true" {...stylex.props(styles.chevron)}>
          <AppIcon name="down" />
        </span>
      </button>
      {open && (
        <PickerPopover name="agent-menu" label="Agent" placement="below-start">
          <AgentOptions agents={agents} agentId={agent?.id} onPick={pick} />
        </PickerPopover>
      )}
    </div>
  );
}

/** The agents as a listbox; it takes focus on the selected agent, and ↑/↓/Home/End move it. */
export function AgentOptions({
  agents,
  agentId,
  onPick,
}: {
  agents: LaunchAgent[];
  agentId: string | undefined;
  onPick: (agentId: string) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
    const current = items.indexOf(document.activeElement as HTMLElement);
    const next =
      e.key === "ArrowDown"
        ? (current + 1) % items.length
        : e.key === "ArrowUp"
          ? (current - 1 + items.length) % items.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? items.length - 1
              : -1;
    if (next < 0) return;
    e.preventDefault();
    items[next]?.focus();
  };

  return (
    <div ref={listRef} role="listbox" aria-label="Agent" onKeyDown={onKeyDown}>
      {agents.map((a) => {
        const selected = a.id === agentId;
        return (
          <button
            key={a.id}
            type="button"
            role="option"
            aria-selected={selected}
            title={[a.command, ...a.args].join(" ")}
            onClick={() => onPick(a.id)}
            {...stylex.props(styles.option, focus.ring, selected && styles.selected)}
          >
            <span aria-hidden="true" {...stylex.props(styles.logo)}>
              <AgentLogo agent={a.name} />
            </span>
            <span {...stylex.props(styles.name)}>{a.name}</span>
            {selected && (
              <span aria-hidden="true" {...stylex.props(styles.check)}>
                <AppIcon name="check" />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

const styles = stylex.create({
  root: {
    position: "relative",
    display: "inline-block",
    marginBottom: space.lg,
  },
  trigger: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.sm,
    height: sizes.control,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.borderControl,
    borderRadius: radius.md,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
    color: theme.text,
    fontFamily: "inherit",
    fontSize: fontSize.sm,
    cursor: "pointer",
    transitionProperty: "background-color",
    transitionDuration: duration.fast,
  },
  triggerOpen: {
    backgroundColor: theme.surfaceHover,
  },
  option: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    width: "100%",
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: {
      default: "transparent",
      ":hover": theme.surfaceHover,
      ":focus": theme.surfaceHover,
    },
    color: theme.textBody,
    fontFamily: "inherit",
    fontSize: fontSize.sm,
    textAlign: "start",
    cursor: "pointer",
  },
  selected: {
    color: theme.text,
  },
  logo: {
    display: "inline-flex",
    color: theme.textMuted,
  },
  name: {
    flex: 1,
    minWidth: 0,
  },
  chevron: {
    display: "inline-flex",
    color: theme.textMuted,
  },
  check: {
    display: "inline-flex",
    color: theme.accent,
  },
});
