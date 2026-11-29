/** Popup above the composer that lists the slash commands matching the typed `/name`. */
import * as stylex from "@stylexjs/stylex";
import { useLayoutEffect, useRef } from "react";
import type { AvailableCommand } from "../../protocol/ws-ui.ts";
import { styled } from "../style/styled.ts";
import {
  duration,
  fontSize,
  fontWeight,
  layer,
  letterSpacing,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
  when,
} from "../style/theme.stylex.ts";

export interface SlashCommandMenuProps {
  /** Element id of the list, referenced by the composer's `aria-controls`. */
  id: string;
  commands: AvailableCommand[];
  activeIndex: number;
  onHover: (index: number) => void;
  onPick: (command: AvailableCommand) => void;
}

/** Element id of one command row, referenced by the composer's `aria-activedescendant`. */
export function slashCommandOptionId(listId: string, index: number): string {
  return `${listId}-${index}`;
}

export function SlashCommandMenu({
  id,
  commands,
  activeIndex,
  onHover,
  onPick,
}: SlashCommandMenuProps) {
  const listRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const row = listRef.current?.querySelector(
      `#${CSS.escape(slashCommandOptionId(id, activeIndex))}`,
    );
    row?.scrollIntoView({ block: "nearest" });
  }, [id, activeIndex]);

  return (
    <div {...styled("slash-command-menu", styles.pane)}>
      <div {...stylex.props(styles.heading)}>
        <span>Commands</span>
        <span {...stylex.props(styles.keys)}>Tab complete · Enter run · Esc close</span>
      </div>
      <div
        ref={listRef}
        id={id}
        role="listbox"
        aria-label="Commands"
        {...stylex.props(styles.list)}
      >
        {commands.map((command, index) => (
          <div
            key={command.name}
            id={slashCommandOptionId(id, index)}
            role="option"
            tabIndex={-1}
            aria-selected={index === activeIndex}
            onMouseDown={(e) => e.preventDefault()}
            onMouseMove={() => index !== activeIndex && onHover(index)}
            onClick={() => onPick(command)}
            onKeyDown={(e) => e.key === "Enter" && onPick(command)}
            {...stylex.props(styles.row, index === activeIndex && styles.rowActive)}
          >
            <span {...stylex.props(styles.name)}>/{command.name}</span>
            {command.inputHint && <span {...stylex.props(styles.hint)}>{command.inputHint}</span>}
            <span {...stylex.props(styles.description)}>{command.description}</span>
            {command.builtin && <span {...stylex.props(styles.tag)}>BotDepot</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

const menuEnter = stylex.keyframes({
  from: { opacity: 0, transform: "scale(0.97)" },
  to: { opacity: 1, transform: "scale(1)" },
});

const styles = stylex.create({
  pane: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: `calc(100% + ${space.sm})`,
    zIndex: layer.popover,
    display: "flex",
    flexDirection: "column",
    backgroundColor: theme.surfaceRaised,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.lg,
    boxShadow: theme.shadowRaised,
    paddingBlock: `${space.xs} ${space.sm}`,
    paddingInline: space.xs,
    transformOrigin: "bottom left",
    animationName: menuEnter,
    animationDuration: duration.fast,
    animationTimingFunction: "ease-out",
  },
  heading: {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: space.md,
    paddingBlock: `${space.xs} ${space.sm}`,
    paddingInline: space.sm,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.caps,
    textTransform: "uppercase",
  },
  keys: {
    display: { default: "inline", [when.noHover]: "none" },
    fontWeight: fontWeight.regular,
    letterSpacing: "normal",
    textTransform: "none",
    whiteSpace: "nowrap",
  },
  list: {
    display: "flex",
    flexDirection: "column",
    gap: space.xxs,
    maxHeight: `min(${sizes.outputMaxHeight}, 50dvh)`,
    overflowY: "auto",
    overscrollBehavior: "contain",
    scrollbarWidth: "thin",
  },
  row: {
    display: "flex",
    alignItems: "baseline",
    gap: space.sm,
    minWidth: 0,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderRadius: radius.md,
    color: theme.textBody,
    fontFamily: theme.sans,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
    cursor: "pointer",
  },
  rowActive: {
    backgroundColor: theme.accentSurface,
    color: theme.text,
  },
  name: {
    flexShrink: 0,
    fontFamily: theme.mono,
    fontWeight: fontWeight.medium,
  },
  hint: {
    flexShrink: 0,
    color: theme.textMuted,
    fontFamily: theme.mono,
  },
  description: {
    flex: 1,
    minWidth: 0,
    color: theme.textMuted,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  tag: {
    flexShrink: 0,
    paddingInline: space.xs,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.sm,
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
});
