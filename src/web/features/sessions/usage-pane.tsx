/** `UsagePane`, the top bar's usage popover: the session's context window and cost, and the account's limits. */

import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import type { QuotaInfo, QuotaMeter, QuotaPool, UsageInfo } from "../../../protocol/ws-ui.ts";
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { looks } from "../../base/controls/looks.ts";
import { costLabel, formatTokens } from "../../base/format.ts";
import { focus } from "../../base/style/focus.ts";
import {
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  space,
  theme,
} from "../../base/style/theme.stylex.ts";

/** Share of a limit above which its meter turns to the warning color. */
const WARNING_SHARE = 0.8;

type Tone = "normal" | "warning" | "error";

/** The share from 0 to 1 a meter shows, from its percent or its amounts. */
function meterShare(m: QuotaMeter): number | undefined {
  if (m.usedPercent !== undefined) return m.usedPercent / 100;
  if (m.used !== undefined && m.limit) return m.used / m.limit;
  return undefined;
}

/** `Dec 17` for a date, `Dec 17, 02:00` for a time, or the raw text when it does not parse. */
function resetLabel(resetsAt: string): string {
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(resetsAt);
  const when = new Date(dateOnly ? `${resetsAt}T00:00:00` : resetsAt);
  if (Number.isNaN(when.getTime())) return resetsAt;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    ...(dateOnly ? {} : { hour: "2-digit", minute: "2-digit" }),
  }).format(when);
}

function amount(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function percentText(share: number): string {
  const percent = share * 100;
  return `${percent > 0 && percent < 10 ? percent.toFixed(1) : Math.round(percent)}%`;
}

/** One figure: a label and its value on a line, then an optional thin meter and a quiet detail. */
function Row({
  label,
  value,
  share,
  tone = "normal",
  detail,
}: {
  label: ReactNode;
  value?: string;
  share?: number;
  tone?: Tone | "muted";
  detail?: string;
}) {
  return (
    <div {...stylex.props(styles.row)}>
      <div {...stylex.props(styles.line)}>
        <span {...stylex.props(looks.truncate, styles.label)}>{label}</span>
        {value && (
          <span
            {...stylex.props(
              styles.value,
              tone === "error" && styles.valueError,
              tone === "muted" && styles.valueMuted,
            )}
          >
            {value}
          </span>
        )}
      </div>
      {share !== undefined && (
        <span aria-hidden="true" {...stylex.props(styles.track)}>
          <span
            style={{ width: `${Math.max(0, Math.min(1, share)) * 100}%` }}
            {...stylex.props(
              styles.fill,
              tone === "warning" && styles.fillWarning,
              tone === "error" && styles.fillError,
            )}
          />
        </span>
      )}
      {detail && <span {...stylex.props(styles.detail)}>{detail}</span>}
    </div>
  );
}

/** A limit as a row; `label` replaces the meter's own, which then leads the detail. */
function MeterRow({ meter, label }: { meter: QuotaMeter; label?: ReactNode }) {
  const share = meterShare(meter);
  const exceeded = meter.status === "exceeded" || (share !== undefined && share >= 1);
  const warning = !exceeded && (meter.status === "warning" || (share ?? 0) >= WARNING_SHARE);
  const amounts =
    meter.used !== undefined && meter.limit !== undefined
      ? `${amount(meter.used)} of ${amount(meter.limit)}${meter.unit ? ` ${meter.unit}` : ""}`
      : undefined;
  const detail = [
    exceeded ? "Limit reached" : undefined,
    label ? meter.label : undefined,
    amounts,
    meter.resetsAt ? `resets ${resetLabel(meter.resetsAt)}` : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Row
      label={label ?? meter.label}
      value={share !== undefined ? percentText(share) : undefined}
      share={share}
      tone={exceeded ? "error" : warning ? "warning" : "normal"}
      detail={detail || undefined}
    />
  );
}

function PoolName({ pool }: { pool: QuotaPool }) {
  if (!pool.url) return <>{pool.label}</>;
  return (
    <a
      href={pool.url}
      target="_blank"
      rel="noreferrer"
      title="Open the provider's usage page"
      {...stylex.props(styles.poolLink, focus.ring)}
    >
      {pool.label}
      <AppIcon name="external" size={11} />
    </a>
  );
}

/**
 * A pool: one row when it has one limit or none, else its name over a row per limit. A pool that
 * cannot be used shows that as its value.
 */
function PoolRows({ pool }: { pool: QuotaPool }) {
  const blocked =
    pool.state === "exhausted"
      ? "Used up"
      : pool.state === "unavailable"
        ? "Unavailable"
        : undefined;
  const [only] = pool.meters;
  if (pool.meters.length === 0) {
    return (
      <Row
        label={<PoolName pool={pool} />}
        value={blocked}
        tone={pool.state === "exhausted" ? "error" : "muted"}
        detail={pool.description}
      />
    );
  }
  if (pool.meters.length === 1 && only && !blocked && !pool.description) {
    return <MeterRow meter={only} label={<PoolName pool={pool} />} />;
  }
  const note = [blocked, pool.description].filter(Boolean).join(" · ");
  return (
    <div {...stylex.props(styles.group)}>
      <span {...stylex.props(styles.groupName)}>
        <PoolName pool={pool} />
      </span>
      {note && <span {...stylex.props(styles.detail)}>{note}</span>}
      {pool.meters.map((m) => (
        <MeterRow key={m.id} meter={m} />
      ))}
    </div>
  );
}

function timeLabel(at: number): string {
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(
    new Date(at),
  );
}

/**
 * The usage popover's body. `showLimits` adds the account's limits: once `quota` arrives,
 * "Loading" before, and the last error.
 */
export function UsagePane({
  usage,
  quota,
  showLimits,
}: {
  usage?: UsageInfo;
  quota?: QuotaInfo;
  showLimits: boolean;
}) {
  const context = usage?.context;
  const contextShare = context ? Math.max(0, Math.min(1, context.share)) : undefined;
  const loaded = quota !== undefined && quota.updatedAt > 0;
  const hasSession = contextShare !== undefined || usage?.cost !== undefined;
  return (
    <div {...stylex.props(styles.pane)}>
      {hasSession && (
        <div {...stylex.props(styles.section)}>
          {context && contextShare !== undefined && (
            <Row
              label="Context window"
              value={percentText(contextShare)}
              share={contextShare}
              tone={contextShare >= WARNING_SHARE ? "warning" : "normal"}
              detail={
                context.used !== undefined && context.size !== undefined
                  ? `${formatTokens(context.used)} of ${formatTokens(context.size)} tokens`
                  : undefined
              }
            />
          )}
          {usage?.cost && <Row label="Cost so far" value={costLabel(usage.cost)} />}
        </div>
      )}
      {showLimits && (
        <div {...stylex.props(styles.section, hasSession && styles.divided)}>
          {quota?.pools.map((p) => (
            <PoolRows key={p.id} pool={p} />
          ))}
          {loaded && quota.pools.length === 0 && (
            <span {...stylex.props(styles.detail)}>The agent reported no account limits.</span>
          )}
          {quota?.error && (
            <span role="alert" {...stylex.props(styles.detail, styles.errorText)}>
              Could not read the account limits: {quota.error}
            </span>
          )}
          {!loaded && !quota?.error && (
            <span {...stylex.props(styles.detail)}>Loading account limits…</span>
          )}
          {loaded && (
            <span {...stylex.props(styles.footer)}>
              Account-wide limits · updated {timeLabel(quota.updatedAt)}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

const styles = stylex.create({
  pane: {
    display: "flex",
    flexDirection: "column",
    gap: space.md,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.snug,
    color: theme.textBody,
  },
  section: {
    display: "flex",
    flexDirection: "column",
    gap: space.md,
  },
  divided: {
    paddingTop: space.md,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: theme.border,
  },
  group: {
    display: "flex",
    flexDirection: "column",
    gap: space.sm,
  },
  groupName: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
  },
  poolLink: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    borderRadius: radius.sm,
    textDecoration: "none",
    color: "inherit",
  },
  row: {
    display: "flex",
    flexDirection: "column",
    gap: space.xxs,
  },
  line: {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: space.md,
    minWidth: 0,
  },
  label: {
    minWidth: 0,
  },
  value: {
    flexShrink: 0,
    color: theme.text,
    fontWeight: fontWeight.semibold,
    fontVariantNumeric: "tabular-nums",
  },
  valueError: {
    color: theme.error,
  },
  valueMuted: {
    color: theme.textMuted,
    fontWeight: fontWeight.regular,
  },
  track: {
    display: "block",
    marginBlock: space.xxs,
    height: 3,
    borderRadius: radius.full,
    backgroundColor: theme.border,
    overflow: "hidden",
  },
  fill: {
    display: "block",
    height: "100%",
    borderRadius: radius.full,
    backgroundColor: theme.accent,
  },
  fillWarning: {
    backgroundColor: theme.warning,
  },
  fillError: {
    backgroundColor: theme.error,
  },
  detail: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontVariantNumeric: "tabular-nums",
  },
  errorText: {
    color: theme.error,
  },
  footer: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontVariantNumeric: "tabular-nums",
  },
});
