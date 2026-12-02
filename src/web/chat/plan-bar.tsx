/** Collapsible live checklist bar for session-scoped ACP plans pinned above the composer, with a progress line. */
import * as stylex from "@stylexjs/stylex";
import { memo } from "react";
import type { Plan, PlanEntry } from "../../protocol/ws-ui.ts";
import { AppIcon, type AppIconName } from "../controls/app-icon.tsx";
import { Disclosure } from "../controls/disclosure.tsx";
import { styled } from "../style/styled.ts";
import {
  duration,
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
  when,
} from "../style/theme.stylex.ts";

export interface PlanBarProps {
  plans: Plan[];
}

export const PlanBar = memo(function PlanBar({ plans }: PlanBarProps) {
  const allEntries = plans.flatMap((p) => p.entries);
  if (allEntries.length === 0) return null;

  const completed = allEntries.filter((e) => e.status === "completed").length;
  const active = allEntries.find((e) => e.status === "in_progress");
  const allDone = completed === allEntries.length;

  return (
    <section aria-label="Agent plan" data-ui-spot="plan-bar" {...styled("plan-bar", styles.wrap)}>
      <div {...stylex.props(styles.card)}>
        <span
          aria-hidden="true"
          {...stylex.props(styles.progress(`${(completed / allEntries.length) * 100}%`))}
        />
        <Disclosure
          variant="bar"
          summary={
            <>
              <span {...stylex.props(styles.label)}>Plan</span>
              <span {...stylex.props(styles.count, allDone && styles.countDone)}>
                {completed}/{allEntries.length}
              </span>
              {active && <span {...stylex.props(styles.current)}>{active.content}</span>}
              {!active && allDone && (
                <span {...stylex.props(styles.current)}>All steps completed</span>
              )}
            </>
          }
        >
          <div {...stylex.props(styles.body)}>
            {plans.map((plan) => (
              <div key={plan.id} {...stylex.props(styles.planGroup)}>
                {plans.length > 1 && <div {...stylex.props(styles.planId)}>{plan.id}</div>}
                <ul {...stylex.props(styles.list)}>
                  {plan.entries.map((entry) => (
                    <PlanEntryRow key={`${plan.id}:${entry.content}`} entry={entry} />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Disclosure>
      </div>
    </section>
  );
});

const PlanEntryRow = memo(function PlanEntryRow({ entry }: { entry: PlanEntry }) {
  const isDone = entry.status === "completed";
  const isActive = entry.status === "in_progress";
  const marker: AppIconName = isDone ? "done" : isActive ? "active" : "todo";

  return (
    <li {...stylex.props(styles.item)}>
      <span
        aria-hidden="true"
        {...stylex.props(
          styles.marker,
          isDone ? styles.markerDone : isActive ? styles.markerActive : styles.markerPending,
        )}
      >
        <AppIcon name={marker} />
      </span>
      <span
        {...stylex.props(styles.text, isDone && styles.textDone, isActive && styles.textActive)}
      >
        {entry.content}
      </span>
    </li>
  );
});

const styles = stylex.create({
  wrap: {
    display: { default: "flex", [when.print]: "none" },
    justifyContent: "center",
    flexShrink: 0,
    width: "100%",
    paddingBlock: `${space.xs} 0`,
    paddingInline: {
      default: space.xl3,
      [when.narrow]: space.lg,
    },
  },
  card: {
    position: "relative",
    overflow: "hidden",
    width: "100%",
    maxWidth: sizes.frameWidth,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
    paddingBlock: space.xxs,
    paddingInline: space.xs,
  },
  /** A 2 px line along the bottom edge, as long as the share of completed steps. */
  progress: (width: string) => ({
    position: "absolute",
    insetInlineStart: 0,
    bottom: 0,
    height: 2,
    width,
    backgroundColor: theme.accent,
    transitionProperty: "width",
    transitionDuration: duration.slow,
    transitionTimingFunction: "ease-out",
  }),
  label: {
    color: theme.text,
    fontWeight: fontWeight.semibold,
    flexShrink: 0,
  },
  count: {
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    fontVariantNumeric: "tabular-nums",
    color: theme.textMuted,
    flexShrink: 0,
  },
  countDone: {
    color: theme.success,
  },
  current: {
    color: theme.textBody,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  body: {
    display: "flex",
    flexDirection: "column",
    gap: space.sm,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    maxHeight: sizes.listMaxHeight,
    overflowY: "auto",
  },
  planGroup: {
    display: "flex",
    flexDirection: "column",
    gap: space.xxs,
  },
  planId: {
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    color: theme.textMuted,
  },
  list: {
    margin: 0,
    padding: 0,
    listStyle: "none",
    display: "flex",
    flexDirection: "column",
    gap: space.xxs,
  },
  item: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
  },
  marker: {
    display: "inline-flex",
    alignSelf: "center",
    flexShrink: 0,
  },
  markerDone: {
    color: theme.success,
  },
  markerActive: {
    color: theme.accent,
  },
  markerPending: {
    color: theme.textMuted,
  },
  text: {
    color: theme.textBody,
  },
  textDone: {
    color: theme.textMuted,
    textDecoration: "line-through",
  },
  textActive: {
    color: theme.text,
    fontWeight: fontWeight.medium,
  },
});
