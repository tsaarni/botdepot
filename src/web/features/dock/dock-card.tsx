/**
 * `DockCard`, the shell shared by the plan and the agent's requests in the Dock: an icon chip,
 * a title with a one-line context, an optional aside, a body, and a footer of actions, lined up
 * with the composer. Requests use an attention tone; the plan uses the quiet one.
 */

import * as stylex from "@stylexjs/stylex";
import { type ReactNode, useId } from "react";
import type { UiSpotId } from "../../../shared/ui-spots.ts";
import { AppIcon, type AppIconName } from "../../base/controls/app-icon.tsx";
import { looks } from "../../base/controls/looks.ts";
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

export type DockCardTone = "quiet" | "warning" | "accent" | "error";

export interface DockCardProps {
  /** Semantic class name of the card, such as `permission-card`. */
  name: string;
  tone: DockCardTone;
  icon: AppIconName;
  title: ReactNode;
  /** One muted line beside the title, cut with an ellipsis. */
  context?: ReactNode;
  /** Controls at the end of the header: a pager, progress, or a collapse toggle. */
  aside?: ReactNode;
  children?: ReactNode;
  /** The footer row of actions. */
  actions?: ReactNode;
  /** Footer items pushed to its end, after `actions`: key hints and the button that dismisses. */
  endActions?: ReactNode;
  /** Marks a card that waits for an answer, so the page's keys go to it (`request-keys.ts`). */
  request?: boolean;
  /** The card ends the Dock in the composer's place, so it keeps the composer's bottom margin. */
  last?: boolean;
  /** The landmark the manual's links highlight; tagged as `data-ui-spot`. */
  uiSpot?: UiSpotId;
}

export function DockCard({
  name,
  tone,
  icon,
  title,
  context,
  aside,
  children,
  actions,
  endActions,
  request,
  last,
  uiSpot,
}: DockCardProps) {
  const titleId = useId();
  return (
    <div {...styled(`${name}-wrap`, styles.wrap, last && styles.wrapLast)}>
      <section
        aria-labelledby={titleId}
        data-request-card={request ? "" : undefined}
        data-ui-spot={uiSpot}
        {...styled(name, styles.card, tone === "quiet" ? styles.quiet : styles.attention)}
      >
        <div {...stylex.props(styles.head)}>
          <span aria-hidden="true" {...stylex.props(styles.chip, chipTones[tone])}>
            <AppIcon name={icon} size={16} />
          </span>
          <div {...stylex.props(styles.heading)}>
            <span id={titleId} {...stylex.props(styles.title)}>
              {title}
            </span>
            {context && <span {...stylex.props(looks.truncate, styles.context)}>{context}</span>}
          </div>
          {aside && <div {...stylex.props(styles.aside)}>{aside}</div>}
        </div>
        {children && <div {...stylex.props(styles.body)}>{children}</div>}
        {(actions || endActions) && (
          <div {...stylex.props(styles.actions)}>
            {actions}
            {endActions && (
              <>
                <span {...stylex.props(styles.spacer)} />
                {endActions}
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

/** Where the body and footer start: past the chip, so it keeps a column of its own. */
const INDENT = `calc(${space.md} + ${sizes.controlSmall} + ${space.md})`;

const styles = stylex.create({
  /** The composer's own side padding, so the card lines up with it. */
  wrap: {
    display: { default: "flex", [when.print]: "none" },
    justifyContent: "center",
    flexShrink: 0,
    width: "100%",
    paddingBlockStart: space.xs,
    paddingInlineStart: { default: space.xl3, [when.narrow]: space.lg },
    paddingInlineEnd: {
      default: `calc(${space.xl3} - var(--dock-overlap, 0px))`,
      [when.narrow]: `calc(${space.lg} - var(--dock-overlap, 0px))`,
    },
  },
  wrapLast: {
    paddingBlockEnd: space.lg,
  },
  card: {
    width: "100%",
    maxWidth: sizes.frameWidth,
    borderWidth: 1,
    borderStyle: "solid",
    borderRadius: radius.lg,
    backgroundColor: theme.surface,
  },
  attention: {
    borderColor: theme.borderStrong,
    boxShadow: theme.shadowRaised,
  },
  quiet: {
    borderColor: theme.border,
  },
  /** One 28px row for the chip, heading, and aside, centered in a 48px header. */
  head: {
    display: "flex",
    alignItems: "flex-start",
    gap: space.md,
    paddingBlock: `calc((${space.xl3} - ${sizes.controlSmall}) / 2)`,
    paddingInline: space.md,
  },
  chip: {
    display: "inline-grid",
    placeItems: "center",
    flexShrink: 0,
    width: sizes.controlSmall,
    height: sizes.controlSmall,
    borderRadius: radius.md,
  },
  heading: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "baseline",
    alignContent: "center",
    columnGap: space.sm,
    flex: 1,
    minWidth: 0,
    minHeight: sizes.controlSmall,
    /** A long title wraps; it does not set the card's width. */
    contain: "inline-size",
  },
  title: {
    color: theme.text,
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
    lineHeight: lineHeight.snug,
    overflowWrap: "anywhere",
  },
  context: {
    minWidth: 0,
    maxWidth: "100%",
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
  },
  aside: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    flexShrink: 0,
    minHeight: sizes.controlSmall,
  },
  body: {
    display: "flex",
    flexDirection: "column",
    gap: space.sm,
    minWidth: 0,
    paddingBlockEnd: space.md,
    paddingInlineStart: { default: INDENT, [when.narrow]: space.md },
    paddingInlineEnd: space.md,
  },
  spacer: {
    flex: 1,
  },
  actions: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.sm,
    paddingBlockEnd: space.md,
    paddingInlineStart: { default: INDENT, [when.narrow]: space.md },
    paddingInlineEnd: space.md,
  },
});

const chipTones = stylex.create({
  quiet: { backgroundColor: theme.surfaceRaised, color: theme.textMuted },
  warning: { backgroundColor: theme.warningSurface, color: theme.warning },
  accent: { backgroundColor: theme.accentSurface, color: theme.accentStrong },
  error: { backgroundColor: theme.errorSurface, color: theme.error },
});
