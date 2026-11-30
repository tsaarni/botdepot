/** `SessionCard`, the hover card beside a sessions drawer row: status, last prompt, and details. */
import * as stylex from "@stylexjs/stylex";
import { useLayoutEffect, useRef, useState } from "react";
import type { SessionInfo } from "../../protocol/ws-ui.ts";
import { AppIcon, type AppIconName } from "../controls/app-icon.tsx";
import { costLabel } from "../cost-label.ts";
import { formatShortRelative } from "../seen-sessions.ts";
import { styled } from "../style/styled.ts";
import {
  duration,
  fontSize,
  fontWeight,
  layer,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
  when,
} from "../style/theme.stylex.ts";
import { formatStatus, SessionStatusIcon } from "./session-status-icon.tsx";

/** Space kept between the card and the window edges. */
const EDGE = 8;

/** `text` with its first letter in upper case. */
function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A compact token count: `812`, `84k`, `1.2M`. */
function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/** A span of time as `45s`, `12m`, `3h 12m`, or `2d 4h`. */
function formatSpan(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return `${Math.max(0, Math.floor(ms / 1000))}s`;
  if (min < 60) return `${min}m`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h ${min % 60}m`;
  return `${Math.floor(hrs / 24)}d ${hrs % 24}h`;
}

/** A start time: `14:02` today, otherwise `Nov 27, 14:02`. */
function formatStart(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (new Date(now).toDateString() === d.toDateString()) return time;
  return `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${time}`;
}

/** The hover card for `session`, placed at `top` and kept inside the window. */
export function SessionCard({
  session,
  top,
  showHost,
}: {
  session: SessionInfo;
  top: number;
  showHost: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [y, setY] = useState(top);

  // Keep the whole card on screen once its height is known.
  useLayoutEffect(() => {
    const height = ref.current?.offsetHeight ?? 0;
    setY(Math.max(EDGE + 40, Math.min(top, window.innerHeight - height - EDGE)));
  }, [top]);

  const summary = session.summary;
  const usage = summary?.usage;
  const context = usage?.context;
  const usageRatio = context ? Math.max(0, Math.min(1, context.share)) : undefined;
  const usageSub = [
    context?.used !== undefined && context.size !== undefined
      ? `${formatTokens(context.used)} / ${formatTokens(context.size)}`
      : undefined,
    usage?.cost ? costLabel(usage.cost) : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  const live = session.status !== "ended" && session.status !== "error";
  const agent = session.agentName ?? session.command;
  const commandLine = [session.command, ...session.args].join(" ");

  const facts: [AppIconName, string, string?][] = [
    [
      "bot",
      summary?.model ? `${agent} · ${summary.model}` : agent,
      commandLine !== agent ? commandLine : undefined,
    ],
    ["folder", session.displayCwd],
  ];
  if (showHost && session.hostname) {
    facts.push(["system", session.os ? `${session.hostname} · ${session.os}` : session.hostname]);
  }

  return (
    <div
      ref={ref}
      role="tooltip"
      style={{ top: `${y}px` }}
      {...styled("session-card", styles.card)}
    >
      <div {...stylex.props(styles.status)}>
        <SessionStatusIcon status={session.status} size={12} decorative />
        <span {...stylex.props(styles.statusText)}>{sentence(formatStatus(session.status))}</span>
        <span aria-hidden="true">·</span>
        <span>{formatShortRelative(session.updatedAt)} ago</span>
      </div>

      <div {...stylex.props(styles.title)}>{session.title}</div>

      {summary?.lastPrompt && (
        <blockquote {...stylex.props(styles.prompt)}>{summary.lastPrompt}</blockquote>
      )}

      <ul {...stylex.props(styles.facts)}>
        {facts.map(([icon, text, full]) => (
          <li key={icon} {...stylex.props(styles.fact)}>
            <span {...stylex.props(styles.factIcon)}>
              <AppIcon name={icon} size={12} />
            </span>
            <span {...stylex.props(styles.factText)}>
              {text}
              {full && full !== text && <span {...stylex.props(styles.factFull)}>{full}</span>}
            </span>
          </li>
        ))}
      </ul>

      {summary && (
        <dl {...stylex.props(styles.stats)}>
          <div {...stylex.props(styles.stat)}>
            <dt {...stylex.props(styles.statLabel)}>
              {summary.prompts === 1 ? "prompt" : "prompts"}
            </dt>
            <dd {...stylex.props(styles.statValue)}>{summary.prompts}</dd>
          </div>
          <div {...stylex.props(styles.stat)}>
            <dt {...stylex.props(styles.statLabel)}>
              {summary.toolCalls === 1 ? "tool call" : "tool calls"}
            </dt>
            <dd {...stylex.props(styles.statValue)}>{summary.toolCalls}</dd>
          </div>
          {usageRatio !== undefined && (
            <div {...stylex.props(styles.stat, styles.statWide)}>
              <dt {...stylex.props(styles.statLabel)}>context</dt>
              <dd {...stylex.props(styles.statValue)}>
                {Math.round(usageRatio * 100)}%
                {usageSub && <span {...stylex.props(styles.statSub)}>{usageSub}</span>}
              </dd>
              <span aria-hidden="true" {...stylex.props(styles.meter)}>
                <span
                  style={{ width: `${usageRatio * 100}%` }}
                  {...stylex.props(styles.meterFill, usageRatio > 0.8 && styles.meterHigh)}
                />
              </span>
            </div>
          )}
        </dl>
      )}

      <div {...stylex.props(styles.footer)}>
        <span>
          Started {formatStart(session.createdAt)}
          {" · "}
          {live ? "running for" : "lasted"}{" "}
          {formatSpan((live ? Date.now() : session.updatedAt) - session.createdAt)}
        </span>
        <span {...stylex.props(styles.id)}>{session.id}</span>
      </div>
    </div>
  );
}

const cardIn = stylex.keyframes({
  from: { opacity: 0, transform: "scale(0.97)" },
  to: { opacity: 1, transform: "scale(1)" },
});

const styles = stylex.create({
  card: {
    position: "fixed",
    left: `calc(min(${sizes.sidebarWidth}, 86vw) + ${space.sm})`,
    zIndex: layer.popover,
    width: sizes.popoverWidth,
    maxWidth: `calc(100vw - min(${sizes.sidebarWidth}, 86vw) - ${space.lg})`,
    pointerEvents: "none",
    display: { default: "flex", [when.smallScreen]: "none", [when.print]: "none" },
    flexDirection: "column",
    gap: space.md,
    paddingBlock: space.md,
    paddingInline: space.lg,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.lg,
    backgroundColor: theme.surfaceRaised,
    boxShadow: theme.shadowRaised,
    transformOrigin: "top left",
    animationName: cardIn,
    animationDuration: duration.fast,
    animationTimingFunction: "ease-out",
  },
  status: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
  statusText: {
    color: theme.textBody,
    fontWeight: fontWeight.medium,
  },
  title: {
    marginTop: `calc(-1 * ${space.sm})`,
    color: theme.text,
    fontSize: fontSize.reading,
    fontWeight: fontWeight.semibold,
    lineHeight: lineHeight.snug,
    overflowWrap: "anywhere",
  },
  /** The latest prompt, quoted and cut to three lines. */
  prompt: {
    margin: 0,
    paddingInlineStart: space.md,
    borderInlineStartWidth: 2,
    borderInlineStartStyle: "solid",
    borderInlineStartColor: theme.borderStrong,
    color: theme.textBody,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
    display: "-webkit-box",
    WebkitLineClamp: 3,
    WebkitBoxOrient: "vertical",
    overflow: "hidden",
    overflowWrap: "anywhere",
  },
  facts: {
    margin: 0,
    padding: 0,
    listStyle: "none",
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
  },
  fact: {
    display: "flex",
    alignItems: "flex-start",
    gap: space.sm,
    color: theme.textBody,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
  },
  factIcon: {
    display: "inline-flex",
    flexShrink: 0,
    paddingTop: 1,
    color: theme.textMuted,
  },
  factText: {
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
    overflowWrap: "anywhere",
  },
  /** The exact command or path behind a shortened fact. */
  factFull: {
    color: theme.textMuted,
    fontFamily: theme.mono,
    fontSize: "11px",
  },
  stats: {
    margin: 0,
    display: "grid",
    gridTemplateColumns: "auto auto 1fr",
    columnGap: space.lg,
    paddingBlock: space.sm,
    borderBlockWidth: 1,
    borderBlockStyle: "solid",
    borderBlockColor: theme.border,
  },
  stat: {
    display: "flex",
    flexDirection: "column-reverse",
    justifyContent: "flex-end",
    position: "relative",
  },
  statWide: {
    minWidth: 0,
  },
  statValue: {
    margin: 0,
    display: "flex",
    alignItems: "baseline",
    gap: space.xs,
    color: theme.text,
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
    fontVariantNumeric: "tabular-nums",
  },
  statSub: {
    color: theme.textMuted,
    fontSize: "11px",
    fontWeight: fontWeight.regular,
  },
  statLabel: {
    color: theme.textMuted,
    fontSize: "11px",
  },
  meter: {
    order: -1,
    display: "block",
    height: 3,
    marginTop: space.xs,
    borderRadius: radius.full,
    backgroundColor: theme.border,
    overflow: "hidden",
  },
  meterFill: {
    display: "block",
    height: "100%",
    borderRadius: radius.full,
    backgroundColor: theme.accent,
  },
  meterHigh: {
    backgroundColor: theme.warning,
  },
  footer: {
    display: "flex",
    justifyContent: "space-between",
    gap: space.sm,
    color: theme.textMuted,
    fontSize: "11px",
    fontVariantNumeric: "tabular-nums",
  },
  id: {
    fontFamily: theme.mono,
  },
});
