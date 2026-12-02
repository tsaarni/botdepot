/** The card that asks the user to answer an agent's permission request. */
import * as stylex from "@stylexjs/stylex";
import { memo, useEffect, useId, useState } from "react";
import type { PermissionOption, PermissionRequest, PermissionScope } from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { Disclosure } from "../controls/disclosure.tsx";
import { Radio } from "../controls/radio.tsx";
import { Breakout } from "../prose/breakout.tsx";
import { styled } from "../style/styled.ts";
import { fontSize, fontWeight, lineHeight, radius, space, theme } from "../style/theme.stylex.ts";
import { commandOf } from "../turns.ts";

export interface PermissionCardProps {
  request: PermissionRequest;
  /** Position among the open requests, shown when there is more than one. */
  index: number;
  count: number;
  /** `scope` is set for an "always" answer when the request offers scopes. */
  onRespond: (requestId: string, optionId: string | null, scope?: PermissionScope) => void;
}

/** How the scope picker names each place an "always" answer is remembered. */
const SCOPE_LABELS: Record<PermissionScope, string> = {
  session: "This session",
  workspace: "This workspace",
  user: "All workspaces",
};

/** One permission request: what the agent wants to do, and one button per answer. */
export const PermissionCard = memo(function PermissionCard({
  request,
  index,
  count,
  onRespond,
}: PermissionCardProps) {
  const command = commandOf(request.rawInput);
  const primary = primaryOption(request.options);
  const reject = rejectOption(request.options);
  const scopes = request.options.some(isAlways) ? (request.scopes ?? []) : [];
  const [scope, setScope] = useState<PermissionScope | undefined>(scopes[0]);
  const scopeName = useId();

  // Enter approves the primary option and Escape rejects/cancels the first open permission card
  // when focus is not inside an interactive control or overlay.
  useEffect(() => {
    if (index !== 0) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.key !== "Enter" && e.key !== "Escape") return;
      if (
        e.target instanceof Element &&
        e.target.closest("button, a, input, textarea, select, [contenteditable]")
      ) {
        return;
      }
      if (
        document.querySelector(
          '.file-drawer[data-expanded="true"], .sessions-nav, [role="dialog"], [role="menu"], [role="listbox"]',
        )
      ) {
        return;
      }
      if (e.key === "Enter" && primary) {
        e.preventDefault();
        onRespond(request.requestId, primary.optionId, isAlways(primary) ? scope : undefined);
      } else if (e.key === "Escape") {
        e.preventDefault();
        onRespond(request.requestId, reject?.optionId ?? null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [index, primary, reject, request.requestId, scope, onRespond]);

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

        {scopes.length > 1 && (
          <fieldset {...stylex.props(styles.scopes)}>
            <legend {...stylex.props(styles.scopesLegend)}>Remember “always” for</legend>
            {scopes.map((s) => {
              const id = `${scopeName}-${s}`;
              return (
                <label key={s} htmlFor={id} {...stylex.props(styles.scope)}>
                  <Radio
                    id={id}
                    name={scopeName}
                    value={s}
                    checked={scope === s}
                    onChange={() => setScope(s)}
                  />
                  {SCOPE_LABELS[s]}
                </label>
              );
            })}
          </fieldset>
        )}

        <div {...stylex.props(styles.actions)}>
          {request.options.map((opt) => (
            <Button
              key={opt.optionId}
              size="small"
              variant={
                opt === primary ? "primary" : opt.kind?.startsWith("reject") ? "ghost" : "default"
              }
              title={
                index === 0 && opt === primary
                  ? `${opt.name} (Enter)`
                  : index === 0 && opt === reject
                    ? `${opt.name} (Esc)`
                    : undefined
              }
              onClick={() =>
                onRespond(request.requestId, opt.optionId, isAlways(opt) ? scope : undefined)
              }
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

/** An answer the agent remembers for later requests. */
function isAlways(opt: PermissionOption): boolean {
  return opt.kind === "allow_always" || opt.kind === "reject_always";
}

/** The one option drawn as the primary action: allow once, else the first allowing option. */
function primaryOption(options: PermissionOption[]): PermissionOption | undefined {
  return (
    options.find((opt) => opt.kind === "allow_once") ??
    options.find((opt) => opt.kind?.startsWith("allow"))
  );
}

/** The option triggered by Escape: reject once, else the first rejecting option. */
function rejectOption(options: PermissionOption[]): PermissionOption | undefined {
  return (
    options.find((opt) => opt.kind === "reject_once") ??
    options.find((opt) => opt.kind?.startsWith("reject"))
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
  scopes: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: space.md,
    rowGap: space.xs,
    margin: 0,
    padding: 0,
    borderWidth: 0,
    color: theme.textBody,
    fontSize: fontSize.xs,
  },
  scopesLegend: {
    float: "left",
    padding: 0,
    marginInlineEnd: space.xs,
    color: theme.textMuted,
  },
  scope: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    cursor: "pointer",
  },
  actions: {
    display: "flex",
    flexWrap: "wrap",
    gap: space.sm,
  },
});
