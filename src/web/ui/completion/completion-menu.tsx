/** Popup listbox of completion candidates for a text field: slash commands, sessions, `@` guests, and paths. */
import * as stylex from "@stylexjs/stylex";
import { Fragment, useRef } from "react";
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { looks } from "../../base/controls/looks.ts";
import { useScrollIntoView } from "../../base/controls/use-scroll-into-view.ts";
import { styled } from "../../base/style/styled.ts";
import {
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
  when,
} from "../../base/style/theme.stylex.ts";
import { AgentLogo } from "../components/agent-logo.tsx";
import { type Candidate, labelRuns } from "./completion.ts";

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

/**
 * The attributes of the text field that opens a completion menu: a combobox that controls the
 * list `listId` while `open`, with row `active` (`-1` for none) as its active descendant.
 */
export function comboboxProps(listId: string, open: boolean, active: number) {
  return {
    role: "combobox",
    "aria-autocomplete": "list",
    "aria-expanded": open,
    "aria-controls": open ? listId : undefined,
    "aria-activedescendant": open && active >= 0 ? completionOptionId(listId, active) : undefined,
  } as const;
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

  useScrollIntoView(listRef, activeIndex >= 0 ? completionOptionId(id, activeIndex) : undefined);

  return (
    <div
      {...styled(
        "completion-menu",
        looks.raisedPane,
        styles.pane,
        placement === "above" ? styles.above : styles.below,
      )}
    >
      {heading && (
        <div {...stylex.props(looks.caps, styles.heading, styles.paneHeading)}>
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
                <div aria-hidden="true" {...stylex.props(looks.caps, styles.heading)}>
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
                <span {...stylex.props(looks.truncate, styles.label)}>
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
                {c.detail && (
                  <span {...stylex.props(looks.truncate, styles.detail)}>{c.detail}</span>
                )}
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

const styles = stylex.create({
  pane: {
    position: "absolute",
    left: 0,
    right: 0,
    display: "flex",
    flexDirection: "column",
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
