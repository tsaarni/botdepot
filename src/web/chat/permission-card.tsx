/** The card that asks the user to answer an agent's permission request. */
import * as stylex from "@stylexjs/stylex";
import { memo } from "react";
import type { PermissionOption, PermissionRequest } from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { Disclosure } from "../controls/disclosure.tsx";
import { Breakout } from "../prose/breakout.tsx";
import { styled } from "../style/styled.ts";
import { fontSize, fontWeight, lineHeight, radius, space, theme } from "../style/theme.stylex.ts";
import { commandOf } from "../turns.ts";

export interface PermissionCardProps {
  request: PermissionRequest;
  /** Position among the open requests, shown when there is more than one. */
  index: number;
  count: number;
  onRespond: (requestId: string, optionId: string | null) => void;
}

/** One permission request: what the agent wants to do, and one button per answer. */
export const PermissionCard = memo(function PermissionCard({
  request,
  index,
  count,
  onRespond,
}: PermissionCardProps) {
  const command = commandOf(request.rawInput);
  const primary = primaryOption(request.options);

  return (
    <Breakout className="permission-breakout">
      <div role="alert" {...styled("permission-card", styles.card)}>
        <div {...stylex.props(styles.head)}>
          <span aria-hidden="true" {...stylex.props(styles.icon)}>
            <AppIcon name="permission" size={16} />
          </span>
          <div {...stylex.props(styles.headText)}>
            <div {...stylex.props(styles.title)}>
              Permission requested{count > 1 ? ` (${index + 1} of ${count})` : ""}: {request.title}
            </div>
          </div>
        </div>

        {command && (
          <div {...stylex.props(styles.command)}>
            <span aria-hidden="true" {...stylex.props(styles.prompt)}>
              $
            </span>
            <code {...stylex.props(styles.commandText)}>{command}</code>
          </div>
        )}

        {request.rawInput !== undefined &&
          (command ? (
            <Disclosure variant="inline" summary={<span>Raw payload</span>}>
              <pre {...stylex.props(styles.code)}>{formatPayload(request.rawInput)}</pre>
            </Disclosure>
          ) : (
            <pre {...stylex.props(styles.code)}>{formatPayload(request.rawInput)}</pre>
          ))}

        <div {...stylex.props(styles.actions)}>
          {request.options.map((opt) => (
            <Button
              key={opt.optionId}
              size="small"
              variant={
                opt === primary ? "primary" : opt.kind?.startsWith("reject") ? "ghost" : "default"
              }
              onClick={() => onRespond(request.requestId, opt.optionId)}
            >
              {opt.name}
            </Button>
          ))}
          {request.options.length === 0 && (
            <Button size="small" onClick={() => onRespond(request.requestId, null)}>
              Cancel
            </Button>
          )}
        </div>
      </div>
    </Breakout>
  );
});

/** The one option drawn as the primary action: allow once, else the first allowing option. */
function primaryOption(options: PermissionOption[]): PermissionOption | undefined {
  return (
    options.find((opt) => opt.kind === "allow_once") ??
    options.find((opt) => opt.kind?.startsWith("allow"))
  );
}

function formatPayload(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

const styles = stylex.create({
  card: {
    display: "flex",
    flexDirection: "column",
    gap: space.md,
    paddingBlock: space.md,
    paddingInline: space.lg,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.warningBorder,
    borderInlineStartWidth: 3,
    borderInlineStartColor: theme.warning,
    borderRadius: radius.lg,
    backgroundColor: theme.surface,
    boxShadow: theme.shadowRaised,
  },
  head: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
  },
  icon: {
    display: "inline-grid",
    placeItems: "center",
    flexShrink: 0,
    width: space.xl2,
    height: space.xl2,
    borderRadius: radius.md,
    backgroundColor: theme.warningSurface,
    color: theme.warning,
  },
  headText: {
    minWidth: 0,
    /** The title wraps; it does not set the card's width. */
    contain: "inline-size",
    flex: 1,
  },
  title: {
    color: theme.text,
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
    lineHeight: lineHeight.snug,
  },
  command: {
    display: "flex",
    alignItems: "baseline",
    gap: space.xs,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
    backgroundColor: theme.canvas,
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
  },
  prompt: {
    color: theme.accent,
    userSelect: "none",
    flexShrink: 0,
  },
  commandText: {
    color: theme.text,
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
  code: {
    margin: 0,
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
    backgroundColor: theme.canvas,
    color: theme.textBody,
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
    overflowX: "auto",
  },
  actions: {
    display: "flex",
    flexWrap: "wrap",
    gap: space.sm,
  },
});
