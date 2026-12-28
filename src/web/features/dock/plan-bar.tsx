/** The agent's live plan above the composer: a quiet Dock card with the current step and progress. */
import * as stylex from "@stylexjs/stylex";
import { memo, useState } from "react";
import type { Plan, PlanEntry } from "../../../protocol/ws-ui.ts";
import {
  duration,
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
} from "../../base/style/theme.stylex.ts";
import { AppIcon, type AppIconName } from "../../ui/app-icon.tsx";
import { IconButton } from "../../ui/icon-button.tsx";
import { DockCard } from "./dock-card.tsx";

export interface PlanBarProps {
  plans: Plan[];
}

/** The plan's steps across all its lists, folded to the current step until the user opens it. */
export const PlanBar = memo(function PlanBar({ plans }: PlanBarProps) {
  const [open, setOpen] = useState(false);
  const allEntries = plans.flatMap((p) => p.entries);
  if (allEntries.length === 0) return null;

  const completed = allEntries.filter((e) => e.status === "completed").length;
  const active = allEntries.find((e) => e.status === "in_progress");
  const allDone = completed === allEntries.length;
  const current = active?.content ?? (allDone ? "All steps completed" : undefined);

  return (
    <DockCard
      name="plan-bar"
      uiSpot="plan-bar"
      tone="quiet"
      icon="plan"
      title="Plan"
      context={current}
      aside={
        <>
          <span aria-hidden="true" {...stylex.props(styles.track)}>
            <span {...stylex.props(styles.fill(`${(completed / allEntries.length) * 100}%`))} />
          </span>
          <span
            role="img"
            aria-label={`${completed} of ${allEntries.length} steps done`}
            {...stylex.props(styles.count, allDone && styles.countDone)}
          >
            {completed}/{allEntries.length}
          </span>
          <IconButton
            variant="quiet"
            icon={open ? "down" : "up"}
            label={open ? "Hide steps" : "Show steps"}
            expanded={open}
            onClick={() => setOpen((was) => !was)}
          />
        </>
      }
    >
      {open && (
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
      )}
    </DockCard>
  );
});

const PlanEntryRow = memo(function PlanEntryRow({ entry }: { entry: PlanEntry }) {
  const isDone = entry.status === "completed";
  const isActive = entry.status === "in_progress";
  const marker: AppIconName = isDone ? "done" : isActive ? "active" : "todo";

  return (
    <li {...stylex.props(styles.item, isDone && styles.itemDone, isActive && styles.itemActive)}>
      <span
        aria-hidden="true"
        {...stylex.props(
          styles.marker,
          isDone ? styles.markerDone : isActive ? styles.markerActive : styles.markerPending,
        )}
      >
        <AppIcon name={marker} />
      </span>
      <span {...stylex.props(isDone && styles.textDone)}>{entry.content}</span>
      {isActive && <span {...stylex.props(styles.note)}>in progress</span>}
    </li>
  );
});

const styles = stylex.create({
  track: {
    display: "block",
    width: "72px",
    height: "3px",
    overflow: "hidden",
    borderRadius: radius.sm,
    backgroundColor: theme.surfaceRaised,
  },
  fill: (width: string) => ({
    display: "block",
    height: "100%",
    width,
    backgroundColor: theme.accent,
    transitionProperty: "width",
    transitionDuration: duration.slow,
    transitionTimingFunction: "ease-out",
  }),
  count: {
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    fontVariantNumeric: "tabular-nums",
    color: theme.textMuted,
  },
  countDone: {
    color: theme.success,
  },
  body: {
    display: "flex",
    flexDirection: "column",
    gap: space.sm,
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
    color: theme.textBody,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.snug,
  },
  itemDone: {
    color: theme.textMuted,
  },
  itemActive: {
    color: theme.text,
    fontWeight: fontWeight.medium,
  },
  marker: {
    display: "inline-flex",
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
  textDone: {
    textDecoration: "line-through",
  },
  note: {
    marginInlineStart: "auto",
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.regular,
  },
});
