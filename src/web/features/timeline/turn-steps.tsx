/**
 * A turn's work steps: each thought and narration stays visible, and the tool calls after it fold
 * under a one-line summary of what they did. Summary lines keep to the text column; tool cards box
 * out to the boxed-block width. The reader can fold every turn's steps under one line instead.
 */

import * as stylex from "@stylexjs/stylex";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  formatDuration,
  formatToolGroupSummary,
  groupStepEntries,
  type StepSegment,
  segmentSteps,
  summarizeSteps,
  summarizeToolCalls,
  type ToolCallTimelineItem,
  type ToolSubject,
  type Turn,
  thoughtParts,
  toolCallsElapsedMs,
  toolDisplayTitle,
  toolSubject,
} from "../../../shared/turns.ts";
import { focus } from "../../base/style/focus.ts";
import { looks } from "../../base/style/looks.ts";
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
import { useStepsMode } from "../../data/state/step-folding.ts";
import { Disclosure } from "../../ui/disclosure.tsx";
import { CompactMarkdown } from "../../views/markdown/markdown-renderer.tsx";
import { MessageStep } from "./message-step.tsx";
import { Notice } from "./notice.tsx";
import { ToolCard } from "./tool-card.tsx";

/**
 * A turn's thoughts, narration, sent messages, and notices with their folded tool calls, and a live
 * status while it runs. When the reader folds work steps, the trace hides under one summary line
 * per turn and the sent messages and notices follow that line. `userName` is as for `MessageStep`.
 */
export const TurnSteps = memo(function TurnSteps({
  turn,
  userName,
}: {
  turn: Turn;
  userName: string;
}) {
  const mode = useStepsMode();
  /** A turn that ended on a failure with no reply opens its tool calls, so the error is in view. */
  const openFailures = !turn.isActive && !turn.finalMessage && turn.stats.failedToolCount > 0;
  const openTools = mode === "tools";
  const trace = (
    <Trace
      key={mode}
      turn={turn}
      userName={userName}
      openFailures={openFailures}
      openTools={openTools}
    />
  );
  if (mode !== "folded") return trace;
  // Sent messages and notices stay outside the fold; any other step is work to fold.
  const outside = turn.steps.filter(
    (step) => step.kind === "notice" || (step.kind === "agent_message" && turn.sent.includes(step)),
  );
  const firstWork = turn.steps.find((step) => !outside.includes(step));
  return (
    <>
      {(turn.isActive || firstWork) && (
        <div data-item-id={firstWork?.id}>
          <Disclosure
            variant="inline"
            toggleStyle={styles.foldedLine}
            defaultExpanded={openFailures}
            leading={
              turn.isActive ? (
                <span {...stylex.props(styles.liveDot)} aria-hidden="true" />
              ) : undefined
            }
            summary={<FoldedSummary turn={turn} />}
          >
            {trace}
          </Disclosure>
        </div>
      )}
      {outside.map((step) =>
        step.kind === "notice" ? (
          <Notice key={step.id} notice={step} />
        ) : (
          step.kind === "agent_message" && (
            <MessageStep key={step.id} item={step} direction="sent" userName={userName} />
          )
        ),
      )}
    </>
  );
});

function Trace({
  turn,
  userName,
  openFailures,
  openTools,
}: {
  turn: Turn;
  userName: string;
  openFailures: boolean;
  openTools: boolean;
}) {
  const segments = useMemo(() => segmentSteps(turn.steps, turn.sent), [turn.steps, turn.sent]);

  return (
    <div {...stylex.props(styles.steps)}>
      {segments.map((segment, index) => (
        <Segment
          key={segment.id}
          segment={segment}
          userName={userName}
          isLast={index === segments.length - 1 && !turn.isActive}
          alone={segments.length === 1 && !turn.isActive}
          openFailures={openFailures}
          openTools={openTools}
        />
      ))}
      {turn.isActive && <LiveStatus turn={turn} />}
    </div>
  );
}

/** A folded turn's one line: what it is doing now while it runs, else what its steps did. */
function FoldedSummary({ turn }: { turn: Turn }) {
  const now = useNow(turn.isActive);
  const { startTs, workStartTs, endTs, failedToolCount, activeLabel, activeSubject } = turn.stats;
  const start = turn.isActive ? workStartTs : startTs;
  const end = turn.isActive ? now : endTs;
  const elapsedMs = start !== undefined && end !== undefined ? end - start : undefined;
  const elapsed = elapsedMs !== undefined && elapsedMs >= 1000 ? formatDuration(elapsedMs) : "";
  return (
    <>
      <span
        {...stylex.props(looks.truncate, styles.summaryText, turn.isActive && styles.summaryActive)}
      >
        {turn.isActive ? (activeLabel ?? "Working…") : summarizeSteps(turn.steps)}
      </span>
      {turn.isActive && activeSubject && <StepSubject subject={activeSubject} />}
      {failedToolCount > 0 && (
        <span {...stylex.props(styles.failedNote)}>{failedToolCount} failed</span>
      )}
      {elapsed && <span {...stylex.props(styles.meta)}>{elapsed}</span>}
    </>
  );
}

/** Muted mono target (file path, command, or search query) beside a tool summary title. */
function StepSubject({ subject }: { subject: ToolSubject }) {
  return (
    <span
      title={subject.tooltip}
      {...stylex.props(looks.truncate, styles.subject, subject.isPath && styles.subjectPath)}
    >
      <bdi>{subject.text}</bdi>
    </span>
  );
}

/** The current time, ticking once a second while `live`. */
function useNow(live: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [live]);
  return now;
}

const Segment = memo(function Segment({
  segment,
  userName,
  isLast,
  alone,
  openFailures,
  openTools,
}: {
  segment: StepSegment;
  userName: string;
  isLast: boolean;
  /** The turn's only step: a lone marker would connect nothing, so the step has none. */
  alone: boolean;
  openFailures: boolean;
  openTools: boolean;
}) {
  const { lead, sent, notice, tools } = segment;
  const marker = lead?.kind === "agent_message" ? "narration" : lead ? "thought" : "tools";
  return (
    <div
      {...stylex.props(
        styles.segment,
        !isLast && styles.segmentConnector,
        alone && styles.segmentAlone,
      )}
    >
      {!alone && <Marker kind={marker} />}
      <div {...stylex.props(styles.segmentBody)}>
        {sent && <MessageStep item={sent} direction="sent" userName={userName} />}
        {notice && <Notice notice={notice} />}
        {lead?.kind === "agent_thought" && (
          <div data-item-id={lead.id} data-quote-source="thought">
            <Thought text={lead.text.trim()} />
          </div>
        )}
        {lead?.kind === "agent_message" && (
          <div data-item-id={lead.id} data-quote-source="reply" {...stylex.props(styles.narration)}>
            <CompactMarkdown text={lead.text.trim()} blocks={lead.blocks} />
          </div>
        )}
        {tools.length > 0 && (
          <div data-item-id={tools[0]?.id} data-quote-source="tool">
            <ToolRun tools={tools} openFailures={openFailures} openTools={openTools} />
          </div>
        )}
      </div>
    </div>
  );
});

/**
 * A segment's mark on the rail, centered on its first line: a filled dot for narration, a hollow
 * ring for a thought, a small dot for tool calls with no text before them, and a pulsing dot for
 * the live status. Shape, not color, tells them apart.
 */
function Marker({ kind }: { kind: "narration" | "thought" | "tools" | "live" }) {
  return (
    <span
      aria-hidden="true"
      {...stylex.props(styles.markerSlot, (kind === "tools" || kind === "live") && styles.slotTool)}
    >
      <span
        {...stylex.props(
          styles.marker,
          kind === "narration" && styles.markerNarration,
          kind === "thought" && styles.markerThought,
          kind === "tools" && styles.markerTools,
          kind === "live" && styles.liveDot,
        )}
      />
    </span>
  );
}

/** A quoted thought, clamped to a few lines until the user asks for the rest. */
function Thought({ text }: { text: string }) {
  const ref = useRef<HTMLQuoteElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const { heading, body } = thoughtParts(text);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a clamped box keeps its size as text streams in, so measure again on every text change.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    const measure = () => setOverflows(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, expanded]);

  return (
    <div {...stylex.props(styles.thought)}>
      <blockquote ref={ref} {...stylex.props(styles.thoughtQuote, !expanded && styles.clamped)}>
        {heading && <strong {...stylex.props(styles.thoughtHeading)}>{heading}</strong>}
        {heading && body && "\n"}
        {body}
      </blockquote>
      {(overflows || expanded) && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          {...stylex.props(styles.moreButton, focus.ring)}
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}

/** The tool calls after one thought or narration, folded under what they did. */
function ToolRun({
  tools,
  openFailures,
  openTools,
}: {
  tools: ToolCallTimelineItem[];
  openFailures: boolean;
  openTools: boolean;
}) {
  const running = tools.find(
    (t) => t.toolCall.status === "in_progress" || t.toolCall.status === "pending",
  );
  const now = useNow(Boolean(running));
  const failedCount = tools.filter((t) => t.toolCall.status === "failed").length;
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const expanded = userExpanded ?? (openTools || (openFailures && failedCount > 0));
  const groups = useMemo(() => groupStepEntries(tools), [tools]);

  const featured = running ?? (tools.length === 1 ? tools[0] : undefined);
  const label = featured ? toolDisplayTitle(featured.toolCall) : summarizeToolCalls(tools);
  const subject = featured ? toolSubject(featured.toolCall) : undefined;
  const runStart = tools[0]?.toolCall.startedAt ?? running?.toolCall.startedAt;
  const elapsedMs = running
    ? runStart !== undefined
      ? Math.max(0, now - runStart)
      : undefined
    : toolCallsElapsedMs(tools);
  const elapsed = elapsedMs !== undefined && elapsedMs >= 1000 ? formatDuration(elapsedMs) : "";

  return (
    <Disclosure
      variant="inline"
      toggleStyle={styles.summaryLine}
      expanded={expanded}
      onExpandedChange={setUserExpanded}
      summary={
        <>
          <span
            {...stylex.props(looks.truncate, styles.summaryText, running && styles.summaryActive)}
          >
            {label}
          </span>
          {subject && <StepSubject subject={subject} />}
          {running && tools.length > 1 && (
            <span {...stylex.props(styles.meta)}>{tools.length} steps</span>
          )}
          {failedCount > 0 && (
            <span {...stylex.props(styles.failedNote)}>{failedCount} failed</span>
          )}
          {elapsed && <span {...stylex.props(styles.meta)}>{elapsed}</span>}
        </>
      }
    >
      {groups.map((entry) =>
        entry.kind === "tool_group" ? (
          <ToolGroup key={entry.id} items={entry.items} openTools={openTools} />
        ) : entry.item.kind === "tool_call" ? (
          <ToolCard key={entry.item.id} toolCall={entry.item.toolCall} />
        ) : null,
      )}
    </Disclosure>
  );
}

const ToolGroup = memo(function ToolGroup({
  items,
  openTools,
}: {
  items: ToolCallTimelineItem[];
  openTools: boolean;
}) {
  const hasRunning = items.some(
    (i) => i.toolCall.status === "in_progress" || i.toolCall.status === "pending",
  );
  const failedCount = items.filter((i) => i.toolCall.status === "failed").length;
  const label = formatToolGroupSummary(items);

  return (
    <Disclosure
      variant="inline"
      toggleStyle={styles.summaryLine}
      defaultExpanded={openTools}
      leading={
        hasRunning ? <span {...stylex.props(styles.liveDot)} aria-hidden="true" /> : undefined
      }
      summary={
        <>
          <span
            {...stylex.props(
              looks.truncate,
              styles.summaryText,
              hasRunning && styles.summaryActive,
            )}
          >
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

/**
 * The running turn's one live row, last on the rail for the whole turn: the pulsing dot, what the
 * agent is doing, and how long the agent has worked since the prompt that started the work, so
 * steering does not reset it. A running tool row names its tool and its own time, so this row
 * then says only that the agent is working.
 */
function LiveStatus({ turn }: { turn: Turn }) {
  const now = useNow(true);

  const { workStartTs, activeLabel } = turn.stats;
  const toolRunning = turn.steps.some(
    (s) =>
      s.kind === "tool_call" &&
      (s.toolCall.status === "in_progress" || s.toolCall.status === "pending"),
  );
  const label = toolRunning ? "Working…" : (activeLabel ?? "Working…");
  const elapsedMs = workStartTs ? Math.max(0, now - workStartTs) : undefined;
  const elapsed = elapsedMs !== undefined && elapsedMs >= 1000 ? formatDuration(elapsedMs) : "";

  return (
    <div role="status" {...stylex.props(styles.segment)}>
      <Marker kind="live" />
      <div {...stylex.props(styles.live)}>
        <span
          {...stylex.props(
            looks.truncate,
            styles.summaryText,
            styles.summaryActive,
            styles.liveShimmer,
          )}
        >
          {label}
        </span>
        {elapsed && <span {...stylex.props(styles.meta)}>{elapsed}</span>}
      </div>
    </div>
  );
}

const pulse = stylex.keyframes({
  "0%, 100%": {
    transform: "scale(0.85)",
    opacity: 0.55,
    boxShadow: `0 0 0 0px color-mix(in srgb, ${theme.accent} 45%, transparent)`,
  },
  "50%": {
    transform: "scale(1.12)",
    opacity: 1,
    boxShadow: `0 0 0 4px color-mix(in srgb, ${theme.accent} 24%, transparent), 0 0 10px color-mix(in srgb, ${theme.accent} 65%, transparent)`,
  },
});

const shimmer = stylex.keyframes({
  "0%": { backgroundPosition: "100% 0" },
  "100%": { backgroundPosition: "0% 0" },
});

/** The rail's marker column plus the gap to the text: the indent of everything on the rail. */
const RAIL_INDENT = `calc(${space.lg} + ${space.sm})`;

const styles = stylex.create({
  /** The work trace hangs on a thin rail, so it reads apart from the reply below it. */
  steps: {
    display: "flex",
    flexDirection: "column",
    gap: space.md,
  },
  segment: {
    position: "relative",
    display: "grid",
    gridTemplateColumns: `${space.lg} minmax(0, 1fr)`,
    columnGap: space.sm,
    alignItems: "start",
  },
  /** Starts at the text column's left edge, like the speaker's name above it. */
  segmentAlone: {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
  /** Connects this segment's marker to the next segment's marker, so the rail ends on the last dot. */
  segmentConnector: {
    "::before": {
      content: '""',
      position: "absolute",
      insetBlockStart: space.sm,
      insetBlockEnd: `calc(-1 * (${space.md} + ${space.sm}))`,
      insetInlineStart: `calc(${space.sm} - 0.5px)`,
      width: 1,
      backgroundColor: theme.border,
    },
  },
  segmentBody: {
    display: "flex",
    flexDirection: "column",
    gap: space.xxs,
    minWidth: 0,
  },
  /** As tall as the first line of a thought or narration, so the marker sits on it. */
  markerSlot: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: `calc(${fontSize.sm} * ${lineHeight.normal})`,
  },
  /** As tall as a tool summary or status row. */
  slotTool: {
    height: `calc(${fontSize.xs} * ${lineHeight.snug} + 2 * ${space.xs})`,
  },
  /** A ring of the page color cuts the rail around each marker. */
  marker: {
    boxSizing: "border-box",
    borderRadius: radius.full,
    boxShadow: `0 0 0 3px ${theme.canvas}`,
  },
  markerNarration: {
    width: 7,
    height: 7,
    backgroundColor: theme.textBody,
  },
  markerThought: {
    width: 7,
    height: 7,
    borderWidth: 1.5,
    borderStyle: "solid",
    borderColor: theme.textMuted,
    backgroundColor: theme.canvas,
  },
  markerTools: {
    width: 5,
    height: 5,
    backgroundColor: theme.borderStrong,
  },
  liveDot: {
    animationName: pulse,
    animationDuration: "1.8s",
    animationTimingFunction: "ease-in-out",
    animationIterationCount: "infinite",
    width: 7,
    height: 7,
    borderRadius: radius.full,
    backgroundColor: theme.accent,
    flexShrink: 0,
  },
  /** A folded turn's line ends at the text column's right edge. */
  foldedLine: {
    maxWidth: `min(100%, ${sizes.textWidth})`,
  },
  /** A tool summary line ends at the text column's right edge, like the thoughts beside it. */
  summaryLine: {
    maxWidth: `min(100%, calc(${sizes.textWidth} - ${RAIL_INDENT}))`,
  },
  live: {
    display: "flex",
    maxWidth: `calc(${sizes.textWidth} - ${RAIL_INDENT})`,
    alignItems: "center",
    gap: space.sm,
    paddingBlock: space.xs,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
  },
  summaryText: {
    fontVariantNumeric: "tabular-nums",
  },
  summaryActive: {
    color: theme.textBody,
    fontWeight: fontWeight.medium,
  },
  /** Shrinks before the title does, so a long path or command never hides what the tool is doing. */
  subject: {
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    color: theme.textMuted,
    minWidth: 0,
    flexShrink: 1000,
  },
  /** Right-to-left so a long path loses its start, not the file name; `<bdi>` keeps it in order. */
  subjectPath: {
    direction: "rtl",
    textAlign: "left",
  },
  liveShimmer: {
    color: "transparent",
    backgroundImage: `linear-gradient(90deg, color-mix(in srgb, ${theme.textMuted} 78%, ${theme.canvas}) 0%, color-mix(in srgb, ${theme.textMuted} 78%, ${theme.canvas}) 40%, ${theme.text} 48%, ${theme.accentStrong} 53%, color-mix(in srgb, ${theme.textMuted} 78%, ${theme.canvas}) 60%, color-mix(in srgb, ${theme.textMuted} 78%, ${theme.canvas}) 100%)`,
    backgroundSize: "300% 100%",
    backgroundRepeat: "no-repeat",
    backgroundClip: "text",
    WebkitBackgroundClip: "text",
    animationName: shimmer,
    animationDuration: "2s",
    animationTimingFunction: "linear",
    animationIterationCount: "infinite",
  },
  meta: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontVariantNumeric: "tabular-nums",
    flexShrink: 0,
  },
  failedNote: {
    color: theme.error,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
    flexShrink: 0,
  },
  thought: {
    /** Reading text ends on the text column's right edge; only tool output widens the steps. */
    contain: "inline-size",
    maxWidth: `calc(${sizes.textWidth} - ${RAIL_INDENT})`,
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: space.xxs,
  },
  /** Muted: the agent thinking to itself, not speaking to the user. */
  thoughtQuote: {
    margin: 0,
    color: theme.textMuted,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  },
  /** A thought's own heading line, as some agents start each thought. */
  thoughtHeading: {
    color: theme.textBody,
    fontWeight: fontWeight.semibold,
  },
  clamped: {
    display: "-webkit-box",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: 3,
    overflow: "hidden",
  },
  moreButton: {
    paddingBlock: 0,
    paddingInline: 0,
    backgroundColor: "transparent",
    borderWidth: 0,
    borderRadius: radius.sm,
    color: { default: theme.textMuted, ":hover": theme.text },
    transitionProperty: "color",
    transitionDuration: duration.fast,
    fontFamily: "inherit",
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
    cursor: "pointer",
  },
  narration: {
    /** Reading text ends on the text column's right edge; only tool output widens the steps. */
    contain: "inline-size",
    maxWidth: `calc(${sizes.textWidth} - ${RAIL_INDENT})`,
    color: theme.textBody,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
    overflowWrap: "break-word",
  },
});
