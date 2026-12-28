/** Rich collapsible card for an ACP tool call: kind and status icons, live timer, locations, diffs, and content. */

import * as stylex from "@stylexjs/stylex";
import { memo, useEffect, useState } from "react";
import type { ToolCallContentItem, ToolCallState } from "../../../protocol/ws-ui.ts";
import { formatDuration, toolDisplayTitle, toolSubject } from "../../../shared/turns.ts";
import { AppIcon, type AppIconName } from "../../base/controls/app-icon.tsx";
import { Disclosure } from "../../base/controls/disclosure.tsx";
import { looks } from "../../base/controls/looks.ts";
import { focus } from "../../base/style/focus.ts";
import {
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
} from "../../base/style/theme.stylex.ts";
import { useFileViewer } from "../../data/files/file-viewer-context.tsx";
import { Breakout } from "./breakout.tsx";
import { DiffView } from "./diff-view.tsx";

export const ToolCard = memo(function ToolCard({ toolCall }: { toolCall: ToolCallState }) {
  const viewer = useFileViewer();
  const isRunning = toolCall.status === "in_progress" || toolCall.status === "pending";
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!isRunning || !toolCall.startedAt) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isRunning, toolCall.startedAt]);

  const elapsedMs =
    isRunning && toolCall.startedAt
      ? Math.max(0, now - toolCall.startedAt)
      : toolCall.startedAt && toolCall.completedAt && toolCall.completedAt > toolCall.startedAt
        ? toolCall.completedAt - toolCall.startedAt
        : undefined;
  const durationLabel =
    elapsedMs !== undefined && elapsedMs >= 1000 ? formatDuration(elapsedMs) : undefined;

  const displayTitle = toolDisplayTitle(toolCall);
  const showRawTitle = displayTitle !== toolCall.title;
  const subject = toolSubject(toolCall);
  const kindIcon = toolKindIcon(toolCall.kind);
  const hasContent = Boolean(toolCall.content && toolCall.content.length > 0);
  const hasLocations = Boolean(toolCall.locations && toolCall.locations.length > 0);
  const hasRaw = toolCall.rawInput !== undefined || toolCall.rawOutput !== undefined;
  const hasDetails = hasContent || hasLocations || hasRaw;
  const commandText = toolCall.kind === "execute" ? toolCall.command : undefined;
  const status = toolStatus(toolCall.status);

  return (
    <Breakout className="tool-card-breakout">
      <Disclosure
        variant="card"
        tone={toolCall.status === "failed" ? "error" : "default"}
        disabled={!hasDetails}
        leading={hasDetails ? undefined : null}
        summary={
          <>
            <span aria-hidden="true" {...stylex.props(styles.kindIcon)}>
              <AppIcon name={kindIcon} />
            </span>
            <span title={displayTitle} {...stylex.props(looks.truncate, styles.title)}>
              {displayTitle}
            </span>
            {subject && (
              <span
                title={subject.tooltip}
                {...stylex.props(
                  looks.truncate,
                  styles.rawTitle,
                  styles.subject,
                  subject.isPath && styles.path,
                )}
              >
                <bdi>{subject.text}</bdi>
              </span>
            )}
            {showRawTitle && (
              <span {...stylex.props(looks.truncate, styles.rawTitle)}>{toolCall.title}</span>
            )}
            <span {...stylex.props(styles.trailing)}>
              {toolCall.autoApproved && (
                <span
                  role="img"
                  aria-label="Approved for you"
                  title="Approved for you: the agent's reviewer allowed this without asking"
                  {...stylex.props(styles.autoApproved)}
                >
                  <AppIcon name="autoApproved" />
                </span>
              )}
              {durationLabel && (
                <span {...stylex.props(styles.duration, isRunning && styles.durationRunning)}>
                  {durationLabel}
                </span>
              )}
              <span
                role="img"
                aria-label={toolCall.status}
                title={toolCall.status}
                {...stylex.props(styles.status, status.style)}
              >
                <AppIcon name={status.icon} />
              </span>
            </span>
          </>
        }
      >
        {hasDetails && (
          <div {...stylex.props(styles.body)}>
            {hasLocations && toolCall.locations && (
              <div {...stylex.props(styles.locations)}>
                {toolCall.locations.map((loc) => (
                  <button
                    key={`${loc.path}:${loc.line ?? ""}`}
                    type="button"
                    disabled={!viewer}
                    onClick={() => viewer?.openFile({ path: loc.path, startLine: loc.line })}
                    title={`Open ${loc.path}${loc.line !== undefined ? `:${loc.line}` : ""}`}
                    {...stylex.props(styles.locationChip, focus.ring)}
                  >
                    <AppIcon name="file" size={12} />
                    <span>
                      {loc.path}
                      {loc.line !== undefined ? `:${loc.line}` : ""}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {commandText && (
              <div {...stylex.props(styles.commandBar)}>
                <span aria-hidden="true" {...stylex.props(styles.promptSign)}>
                  $
                </span>
                <code {...stylex.props(styles.commandCode)}>{commandText}</code>
              </div>
            )}

            {hasContent && toolCall.content && (
              <div {...stylex.props(styles.contentStack)}>
                {keyedContentItems(toolCall.content).map(({ key, item }) => (
                  <ToolContentBlockView
                    key={key}
                    item={item}
                    isExecute={toolCall.kind === "execute"}
                  />
                ))}
              </div>
            )}

            {hasRaw &&
              (hasContent ? (
                <div {...stylex.props(styles.rawFold)}>
                  <Disclosure variant="inline" summary={<span>Raw payload</span>}>
                    <RawPayloadView rawInput={toolCall.rawInput} rawOutput={toolCall.rawOutput} />
                  </Disclosure>
                </div>
              ) : (
                <RawPayloadView rawInput={toolCall.rawInput} rawOutput={toolCall.rawOutput} />
              ))}
          </div>
        )}
      </Disclosure>
    </Breakout>
  );
});

function ToolContentBlockView({
  item,
  isExecute,
}: {
  item: ToolCallContentItem;
  isExecute: boolean;
}) {
  const viewer = useFileViewer();

  switch (item.type) {
    case "diff":
      return <DiffView change={item} />;
    case "terminal":
      return (
        <div {...stylex.props(styles.metaBadge)}>
          <AppIcon name="terminal" size={12} />
          <span>Terminal {item.terminalId}</span>
        </div>
      );
    case "session":
      return (
        <div {...stylex.props(styles.metaBadge)}>
          <span>Subagent session{item.sessionId ? ` ${item.sessionId}` : ""}</span>
        </div>
      );
    case "content": {
      const c = item.content;
      switch (c.type) {
        case "text":
          return (
            <pre {...stylex.props(styles.codeBox, isExecute && styles.terminalBox)}>{c.text}</pre>
          );
        case "image": {
          const src = `data:${c.mimeType};base64,${c.data}`;
          return (
            <div {...stylex.props(styles.imageWrap)}>
              <img src={src} alt="Tool output" {...stylex.props(styles.image)} />
            </div>
          );
        }
        case "resource_link":
          return (
            <button
              type="button"
              disabled={!viewer}
              onClick={() => viewer?.openFile({ path: c.uri })}
              {...stylex.props(styles.locationChip, focus.ring)}
            >
              <AppIcon name="file" size={12} />
              <span>{c.title || c.name || c.uri}</span>
            </button>
          );
        case "resource":
          return (
            <div {...stylex.props(styles.resourceBox)}>
              <button
                type="button"
                disabled={!viewer}
                onClick={() => viewer?.openFile({ path: c.resource.uri })}
                {...stylex.props(styles.locationChip, focus.ring)}
              >
                <AppIcon name="file" size={12} />
                <span>{c.resource.uri}</span>
              </button>
              {c.resource.text && <pre {...stylex.props(styles.codeBox)}>{c.resource.text}</pre>}
            </div>
          );
        default:
          return null;
      }
    }
  }
}

function RawPayloadView({ rawInput, rawOutput }: { rawInput?: unknown; rawOutput?: unknown }) {
  return (
    <>
      {rawInput !== undefined && (
        <>
          <div {...stylex.props(styles.label)}>Input</div>
          <pre {...stylex.props(styles.codeBox)}>{formatPayload(rawInput)}</pre>
        </>
      )}
      {rawOutput !== undefined && (
        <>
          <div {...stylex.props(styles.label)}>Output</div>
          <pre {...stylex.props(styles.codeBox)}>{formatPayload(rawOutput)}</pre>
        </>
      )}
    </>
  );
}

function keyedContentItems(
  items: ToolCallContentItem[],
): Array<{ key: string; item: ToolCallContentItem }> {
  const counts = new Map<string, number>();
  return items.map((item) => {
    let base: string;
    switch (item.type) {
      case "diff":
        base = `diff:${item.path}`;
        break;
      case "terminal":
        base = `terminal:${item.terminalId}`;
        break;
      case "session":
        base = `session:${item.sessionId ?? ""}`;
        break;
      case "content":
        base =
          item.content.type === "text"
            ? `text:${item.content.text.slice(0, 40)}`
            : item.content.type === "resource_link"
              ? `link:${item.content.uri}`
              : item.content.type === "resource"
                ? `res:${item.content.resource.uri}`
                : `${item.content.type}:${item.content.mimeType}`;
        break;
    }
    const n = counts.get(base) ?? 0;
    counts.set(base, n + 1);
    return { key: n === 0 ? base : `${base}#${n}`, item };
  });
}

function toolKindIcon(kind?: string): AppIconName {
  switch (kind) {
    case "read":
      return "page";
    case "move":
      return "move";
    case "edit":
      return "edit";
    case "delete":
      return "trash";
    case "search":
      return "search";
    case "execute":
      return "terminal";
    case "fetch":
      return "globe";
    case "think":
      return "think";
    default:
      return "tool";
  }
}

/** A tool payload as text: strings as they are, anything else as indented JSON. */
export function formatPayload(value: unknown): string {
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}

/** A tool call's status as an icon and its color: shape and color tell it apart, never color alone. */
function toolStatus(status: string): { icon: AppIconName; style: stylex.StyleXStyles } {
  switch (status) {
    case "completed":
      return { icon: "done", style: styles.statusCompleted };
    case "failed":
      return { icon: "failed", style: styles.statusFailed };
    case "in_progress":
      return { icon: "running", style: [looks.spin, styles.statusRunning] };
    default:
      return { icon: "pending", style: styles.statusPending };
  }
}

const styles = stylex.create({
  kindIcon: {
    display: "inline-flex",
    alignItems: "center",
    color: theme.textMuted,
    flexShrink: 0,
  },
  status: {
    display: "inline-flex",
    flexShrink: 0,
  },
  statusPending: {
    color: theme.textMuted,
  },
  statusRunning: {
    color: theme.accent,
  },
  statusCompleted: {
    color: theme.success,
  },
  statusFailed: {
    color: theme.error,
  },
  title: {
    color: theme.text,
    fontWeight: fontWeight.medium,
  },
  rawTitle: {
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    color: theme.textMuted,
    minWidth: 0,
  },
  /** Shrinks before the title does, so a long command never hides the agent's description. */
  subject: {
    flexShrink: 1000,
  },
  /** Right-to-left so a long path loses its start, not the file name; `<bdi>` keeps it in order. */
  path: {
    direction: "rtl",
    textAlign: "left",
  },
  trailing: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.sm,
    marginInlineStart: "auto",
    flexShrink: 0,
  },
  autoApproved: {
    display: "inline-flex",
    flexShrink: 0,
    color: theme.textMuted,
  },
  duration: {
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    fontVariantNumeric: "tabular-nums",
    color: theme.textMuted,
    flexShrink: 0,
  },
  durationRunning: {
    color: theme.accent,
  },
  body: {
    display: "flex",
    flexDirection: "column",
    gap: space.sm,
    paddingTop: space.xs,
  },
  locations: {
    display: "flex",
    flexWrap: "wrap",
    gap: space.xs,
  },
  locationChip: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    backgroundColor: { default: theme.surfaceRaised, ":hover": theme.surfaceHover },
    color: { default: theme.textBody, ":hover": theme.accentStrong },
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: theme.border, ":hover": theme.borderStrong },
    borderRadius: radius.sm,
    paddingBlock: space.xxs,
    paddingInline: space.xs,
    cursor: { default: "pointer", ":disabled": "default" },
  },
  commandBar: {
    display: "flex",
    alignItems: "baseline",
    gap: space.xs,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    backgroundColor: theme.canvas,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    overflowX: "auto",
  },
  promptSign: {
    color: theme.accent,
    userSelect: "none",
    flexShrink: 0,
  },
  commandCode: {
    // Browsers give `code` a font of its own.
    fontFamily: "inherit",
    color: theme.text,
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
  contentStack: {
    display: "flex",
    flexDirection: "column",
    gap: space.sm,
  },
  metaBadge: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    alignSelf: "flex-start",
    paddingBlock: space.xxs,
    paddingInline: space.sm,
    borderRadius: radius.sm,
    backgroundColor: theme.surfaceRaised,
    color: theme.textMuted,
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
  },
  imageWrap: {
    padding: space.sm,
    backgroundColor: theme.canvas,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
  },
  image: {
    display: "block",
    maxWidth: "100%",
    maxHeight: sizes.outputMaxHeight,
    objectFit: "contain",
  },
  resourceBox: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: space.xs,
  },
  rawFold: {
    marginTop: space.xxs,
  },
  label: {
    fontSize: fontSize.xs,
    textTransform: "uppercase",
    color: theme.textMuted,
  },
  codeBox: {
    margin: 0,
    backgroundColor: theme.canvas,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
    paddingBlock: space.sm,
    paddingInline: space.md,
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
    overflowX: "auto",
    maxHeight: sizes.outputMaxHeight,
    color: theme.textBody,
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
  terminalBox: {
    borderColor: theme.borderStrong,
  },
});
