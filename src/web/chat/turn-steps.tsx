/** Foldable per-turn work steps: quoted thoughts within reading measure, tool cards in wide track. */
import * as stylex from "@stylexjs/stylex";
import { memo, useEffect, useMemo, useState } from "react";
import type { TimelineItem } from "../../protocol/ws-ui.ts";
import { Disclosure } from "../controls/disclosure.tsx";
import {
  duration,
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
} from "../style/theme.stylex.ts";
import {
  formatDuration,
  formatToolGroupSummary,
  groupStepEntries,
  type ToolCallTimelineItem,
  type Turn,
} from "../turns.ts";
import { ToolCard } from "./tool-card.tsx";

/** A turn's folded work steps under a one-line summary. */
export const TurnSteps = memo(function TurnSteps({ turn }: { turn: Turn }) {
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!turn.isActive) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [turn.isActive]);

  const unrecoveredFailure = !turn.isActive && !turn.finalMessage && turn.stats.failedToolCount > 0;
  const expanded = userExpanded ?? unrecoveredFailure;

  const { toolCount, failedToolCount, thoughtCount, startTs, endTs, activeLabel } = turn.stats;
  const elapsedMs =
    turn.isActive && startTs
      ? Math.max(0, now - startTs)
      : startTs && endTs && endTs > startTs
        ? endTs - startTs
        : undefined;

  const summaryText = buildSummaryText({
    isActive: turn.isActive,
    activeLabel,
    toolCount,
    failedToolCount,
    thoughtCount,
    elapsedMs,
  });

  const canExpand = turn.steps.length > 0;
  const groupedSteps = useMemo(() => groupStepEntries(turn.steps), [turn.steps]);

  return (
    <Disclosure
      variant="inline"
      expanded={expanded}
      onExpandedChange={setUserExpanded}
      disabled={!canExpand}
      leading={
        turn.isActive ? <span {...stylex.props(styles.liveDot)} aria-hidden="true" /> : undefined
      }
      summary={
        <>
          <span {...stylex.props(styles.summaryText, turn.isActive && styles.summaryActive)}>
            {summaryText}
          </span>
          {turn.isActive && canExpand && (
            <span {...stylex.props(styles.hint)}>{expanded ? "Hide steps" : "Show steps"}</span>
          )}
        </>
      }
    >
      {groupedSteps.map((entry) =>
        entry.kind === "tool_group" ? (
          <ToolGroup key={entry.id} items={entry.items} />
        ) : (
          <StepEntry key={entry.item.id} item={entry.item} />
        ),
      )}
    </Disclosure>
  );
});

const ToolGroup = memo(function ToolGroup({ items }: { items: ToolCallTimelineItem[] }) {
  const hasRunning = items.some(
    (i) => i.toolCall.status === "in_progress" || i.toolCall.status === "pending",
  );
  const failedCount = items.filter((i) => i.toolCall.status === "failed").length;
  const label = formatToolGroupSummary(items);

  return (
    <Disclosure
      variant="inline"
      leading={
        hasRunning ? <span {...stylex.props(styles.liveDot)} aria-hidden="true" /> : undefined
      }
      summary={
        <>
          <span {...stylex.props(styles.summaryText, hasRunning && styles.summaryActive)}>
            {label}
          </span>
          {failedCount > 0 && (
            <span {...stylex.props(styles.failedNote)}>{failedCount} failed</span>
          )}
        </>
      }
    >
      {items.map((item) => (
        <ToolCard key={item.id} toolCall={item.toolCall} />
      ))}
    </Disclosure>
  );
});

function buildSummaryText(opts: {
  isActive: boolean;
  activeLabel?: string;
  toolCount: number;
  failedToolCount: number;
  thoughtCount: number;
  elapsedMs?: number;
}): string {
  const { isActive, activeLabel, toolCount, failedToolCount, thoughtCount, elapsedMs } = opts;
  const elapsed =
    elapsedMs !== undefined && elapsedMs >= 1000 ? formatDuration(elapsedMs) : undefined;

  if (isActive) {
    const parts: string[] = [activeLabel ?? "Working…"];
    if (toolCount > 0) parts.push(`${toolCount} ${toolCount === 1 ? "step" : "steps"}`);
    if (elapsed) parts.push(elapsed);
    return parts.join(" · ");
  }

  const parts: string[] = [];
  if (elapsed) parts.push(`Worked for ${elapsed}`);
  if (toolCount > 0) {
    const retryNote =
      failedToolCount > 0
        ? ` (${failedToolCount} ${failedToolCount === 1 ? "retry" : "retries"})`
        : "";
    parts.push(`${toolCount} ${toolCount === 1 ? "tool call" : "tool calls"}${retryNote}`);
  } else if (thoughtCount > 0) {
    parts.push(thoughtCount === 1 ? "Thought" : `${thoughtCount} thoughts`);
  }
  return parts.length > 0 ? parts.join(" · ") : "Activity";
}

const StepEntry = memo(function StepEntry({ item }: { item: TimelineItem }) {
  switch (item.kind) {
    case "agent_thought":
      return <blockquote {...stylex.props(styles.thoughtQuote)}>{item.text.trim()}</blockquote>;
    case "agent_message":
      return <div {...stylex.props(styles.narration)}>{item.text.trim()}</div>;
    case "tool_call":
      return <ToolCard toolCall={item.toolCall} />;
    default:
      return null;
  }
});

const pulse = stylex.keyframes({
  "50%": { opacity: 0.35 },
});

const styles = stylex.create({
  liveDot: {
    animationName: pulse,
    animationDuration: duration.live,
    animationTimingFunction: "ease-in-out",
    animationIterationCount: "infinite",
    width: space.sm,
    height: space.sm,
    borderRadius: radius.full,
    backgroundColor: theme.accent,
    flexShrink: 0,
  },
  summaryText: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontVariantNumeric: "tabular-nums",
  },
  summaryActive: {
    color: theme.textBody,
    fontWeight: fontWeight.medium,
  },
  hint: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
    flexShrink: 0,
  },
  failedNote: {
    color: theme.error,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
    flexShrink: 0,
  },
  thoughtQuote: {
    /** Reading text wraps at the text column; only tool output widens the steps. */
    contain: "inline-size",
    margin: 0,
    maxWidth: sizes.textWidth,
    color: theme.textMuted,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  },
  narration: {
    /** Reading text wraps at the text column; only tool output widens the steps. */
    contain: "inline-size",
    maxWidth: sizes.textWidth,
    color: theme.textMuted,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  },
});
