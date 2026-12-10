/** Popup listbox of completion candidates for a text field: slash commands, sessions, `@` guests, and paths. */
import * as stylex from "@stylexjs/stylex";
import { Fragment, useLayoutEffect, useRef } from "react";
import { type Candidate, labelRuns } from "../completion.ts";
import { AppIcon } from "../controls/app-icon.tsx";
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
import { AgentLogo } from "./agent-logo.tsx";

export interface CompletionMenuProps {
  /** Element id of the list, referenced by the field's `aria-controls`. */
  id: string;
  /** The list's accessible name. */
  label: string;
  /** A heading row with the menu's keys; omitted for a plain list. */
  heading?: { title: string; keys: string };
  candidates: Candidate[];
  activeIndex: number;
  /** Matches left out of the list, shown as a "keep typing" note. */
  more?: number;
  /** Open above the field (the composer) or below it (the launch form). */
  placement: "above" | "below";
  onHover: (index: number) => void;
  onPick: (index: number) => void;
}

/** Element id of one row, referenced by the field's `aria-activedescendant`. */
export function completionOptionId(listId: string, index: number): string {
  return `${listId}-${index}`;
}

export function CompletionMenu({
  id,
  label,
  heading,
  candidates,
  activeIndex,
  more = 0,
  placement,
  onHover,
  onPick,
}: CompletionMenuProps) {
  const listRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (activeIndex < 0) return;
    listRef.current
      ?.querySelector(`#${CSS.escape(completionOptionId(id, activeIndex))}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [id, activeIndex]);

  return (
    <div
      {...styled(
        "completion-menu",
        styles.pane,
        placement === "above" ? styles.above : styles.below,
      )}
    >
      {heading && (
        <div {...stylex.props(styles.heading, styles.paneHeading)}>
          <span>{heading.title}</span>
          <span {...stylex.props(styles.keys)}>{heading.keys}</span>
        </div>
      )}
      <div ref={listRef} id={id} role="listbox" aria-label={label} {...stylex.props(styles.list)}>
        {candidates.map((c, index) => {
          const groupStart = c.group && c.group !== candidates[index - 1]?.group;
          return (
            <Fragment key={c.key}>
              {groupStart && (
                <div aria-hidden="true" {...stylex.props(styles.heading)}>
                  {c.group}
                </div>
              )}
              <div
                id={completionOptionId(id, index)}
                role="option"
                tabIndex={-1}
                aria-selected={index === activeIndex}
                // Keep focus in the field while picking with the pointer.
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => index !== activeIndex && onHover(index)}
                onClick={() => onPick(index)}
                onKeyDown={(e) => e.key === "Enter" && onPick(index)}
                {...stylex.props(styles.row, index === activeIndex && styles.rowActive)}
              >
                {c.agent !== undefined ? (
                  <span aria-hidden="true" {...stylex.props(styles.icon)}>
                    <AgentLogo agent={c.agent} />
                  </span>
                ) : (
                  c.icon && (
                    <span aria-hidden="true" {...stylex.props(styles.icon)}>
                      <AppIcon name={c.icon} />
                    </span>
                  )
                )}
                <span {...stylex.props(styles.label)}>
                  {labelRuns(c.label, c.matched).map((run) =>
                    run.matched ? (
                      <span key={run.start} {...stylex.props(styles.typed)}>
                        {run.text}
                      </span>
                    ) : (
                      <Fragment key={run.start}>{run.text}</Fragment>
                    ),
                  )}
                </span>
                {c.hint && <span {...stylex.props(styles.hint)}>{c.hint}</span>}
                {c.detail && <span {...stylex.props(styles.detail)}>{c.detail}</span>}
                {c.tag && <span {...stylex.props(styles.tag)}>{c.tag}</span>}
              </div>
            </Fragment>
          );
        })}
      </div>
      {more > 0 && (
        <div aria-hidden="true" {...stylex.props(styles.more)}>
          {more} more; keep typing
        </div>
      )}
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
    zIndex: layer.popover,
    display: "flex",
    flexDirection: "column",
    backgroundColor: theme.surfaceRaised,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.lg,
    boxShadow: theme.shadowRaised,
    paddingBlock: space.xs,
    paddingInline: space.xs,
    animationName: menuEnter,
    animationDuration: duration.fast,
    animationTimingFunction: "ease-out",
  },
  above: {
    bottom: `calc(100% + ${space.sm})`,
    transformOrigin: "bottom left",
  },
  below: {
    top: `calc(100% + ${space.xs})`,
    transformOrigin: "top left",
  },
  heading: {
    paddingBlock: `${space.sm} ${space.xxs}`,
    paddingInline: space.sm,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.caps,
    lineHeight: lineHeight.tight,
    textTransform: "uppercase",
  },
  paneHeading: {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: space.md,
    paddingBlock: `${space.xs} ${space.sm}`,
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
    alignItems: "center",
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
  icon: {
    display: "inline-flex",
    flexShrink: 0,
    color: theme.textMuted,
  },
  label: {
    flexShrink: 0,
    maxWidth: "70%",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontFamily: theme.mono,
    fontWeight: fontWeight.medium,
  },
  typed: {
    color: theme.text,
    fontWeight: fontWeight.semibold,
  },
  hint: {
    flexShrink: 0,
    color: theme.textMuted,
    fontFamily: theme.mono,
  },
  detail: {
    flex: 1,
    minWidth: 0,
    color: theme.textMuted,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  tag: {
    flexShrink: 0,
    marginInlineStart: "auto",
    paddingInline: space.xs,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.sm,
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
  more: {
    paddingBlock: space.xs,
    paddingInline: space.sm,
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
});
