/** `UsagePane`, the top bar's usage popover: the session's context window and cost, and the account's limits. */

import * as stylex from "@stylexjs/stylex";
import type { QuotaInfo, QuotaMeter, QuotaPool, UsageInfo } from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { looks } from "../controls/looks.ts";
import { costLabel } from "../cost-label.ts";
import { focus } from "../style/focus.ts";
import { fontSize, radius, space, theme } from "../style/theme.stylex.ts";

/** Share of a limit above which its bar turns to the warning color. */
const WARNING_SHARE = 0.8;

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

function Bar({ share, tone }: { share: number; tone: "normal" | "warning" | "error" }) {
  const width = `${Math.round(Math.max(0, Math.min(1, share)) * 100)}%`;
  return (
    <span aria-hidden="true" {...stylex.props(styles.track)}>
      <span
        {...stylex.props(
          styles.fill(width),
          tone === "warning" && styles.fillWarning,
          tone === "error" && styles.fillError,
        )}
      />
    </span>
  );
}

function Meter({ meter }: { meter: QuotaMeter }) {
  const share = meterShare(meter);
  const exceeded = meter.status === "exceeded" || (share !== undefined && share >= 1);
  const warning = !exceeded && (meter.status === "warning" || (share ?? 0) >= WARNING_SHARE);
  const amounts =
    meter.used !== undefined && meter.limit !== undefined
      ? `${amount(meter.used)} of ${amount(meter.limit)}${meter.unit ? ` ${meter.unit}` : ""}`
      : undefined;
  const percent = share !== undefined ? `${Math.round(share * 100)}% used` : undefined;
  const detail = [
    exceeded ? "Limit reached" : undefined,
    amounts ?? percent,
    meter.resetsAt ? `resets ${resetLabel(meter.resetsAt)}` : undefined,
  ].filter(Boolean);
  return (
    <div {...stylex.props(styles.meter)}>
      <div {...stylex.props(styles.meterHead)}>
        <span {...stylex.props(styles.meterLabel)}>{meter.label}</span>
        {amounts && percent && <span {...stylex.props(styles.muted)}>{percent}</span>}
      </div>
      {share !== undefined && (
        <Bar share={share} tone={exceeded ? "error" : warning ? "warning" : "normal"} />
      )}
      <span {...stylex.props(styles.muted, exceeded && styles.errorText)}>
        {detail.join(" · ")}
      </span>
    </div>
  );
}

function Pool({ pool }: { pool: QuotaPool }) {
  const unavailable = pool.state === "unavailable" || pool.state === "exhausted";
  return (
    <div {...stylex.props(styles.pool)}>
      <div {...stylex.props(styles.poolHead)}>
        {pool.url ? (
          <a
            href={pool.url}
            target="_blank"
            rel="noreferrer"
            title="Open the provider's usage page"
            {...stylex.props(styles.poolLink, focus.ring)}
          >
            {pool.label}
            <AppIcon name="external" size={12} />
          </a>
        ) : (
          <span {...stylex.props(styles.poolLabel)}>{pool.label}</span>
        )}
        {unavailable && (
          <span {...stylex.props(styles.muted)}>
            {pool.state === "exhausted" ? "Used up" : "Unavailable"}
          </span>
        )}
      </div>
      {pool.description && <span {...stylex.props(styles.muted)}>{pool.description}</span>}
      {pool.meters.map((m) => (
        <Meter key={m.id} meter={m} />
      ))}
    </div>
  );
}

function updatedLabel(updatedAt: number): string {
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(
    new Date(updatedAt),
  );
}

/**
 * The usage popover's body. `showLimits` shows the account section: limits once `quota` arrives,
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
  return (
    <div {...stylex.props(styles.pane)}>
      {context && contextShare !== undefined && (
        <section {...stylex.props(styles.section)}>
          <span {...stylex.props(looks.caps)}>Context window</span>
          <Bar share={contextShare} tone={contextShare >= WARNING_SHARE ? "warning" : "normal"} />
          <span {...stylex.props(styles.muted)}>
            {context.used !== undefined && context.size !== undefined
              ? `${Math.round(context.used / 1000)}k of ${Math.round(context.size / 1000)}k tokens (${Math.round(contextShare * 100)}%)`
              : `${Math.round(contextShare * 100)}% used`}
          </span>
        </section>
      )}
      {usage?.cost && (
        <section {...stylex.props(styles.section)}>
          <span {...stylex.props(looks.caps)}>Cost so far</span>
          <span {...stylex.props(styles.value)}>{costLabel(usage.cost)}</span>
        </section>
      )}
      {showLimits && (
        <section {...stylex.props(styles.section)}>
          <span {...stylex.props(looks.caps)}>Account limits</span>
          {loaded && quota.pools.length === 0 && (
            <span {...stylex.props(styles.muted)}>The agent reported no limits.</span>
          )}
          {quota?.pools.map((p) => (
            <Pool key={p.id} pool={p} />
          ))}
          {quota?.error && (
            <span role="alert" {...stylex.props(styles.errorText)}>
              Could not read the limits: {quota.error}
            </span>
          )}
          {(loaded || !quota?.error) && (
            <span {...stylex.props(styles.muted)}>
              {loaded
                ? `For the whole account, not this session · updated ${updatedLabel(quota.updatedAt)}`
                : "Loading…"}
            </span>
          )}
        </section>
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
    color: theme.textBody,
  },
  section: {
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
  },
  pool: {
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
    paddingBlock: space.sm,
    paddingInline: space.sm,
    borderRadius: radius.md,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
  },
  poolHead: {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: space.sm,
  },
  poolLabel: {
    color: theme.text,
  },
  poolLink: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    color: theme.text,
    textDecoration: { default: "none", ":hover": "underline" },
    borderRadius: radius.sm,
  },
  meter: {
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
  },
  meterHead: {
    display: "flex",
    justifyContent: "space-between",
    gap: space.sm,
  },
  meterLabel: {
    color: theme.textBody,
  },
  value: {
    color: theme.text,
    fontVariantNumeric: "tabular-nums",
  },
  muted: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontVariantNumeric: "tabular-nums",
  },
  errorText: {
    color: theme.error,
    fontSize: fontSize.xs,
  },
  track: {
    display: "block",
    width: "100%",
    height: space.xs,
    borderRadius: radius.full,
    backgroundColor: theme.surfaceHover,
    overflow: "hidden",
  },
  fill: (width: string) => ({
    display: "block",
    width,
    height: "100%",
    borderRadius: radius.full,
    backgroundColor: theme.accent,
  }),
  fillWarning: {
    backgroundColor: theme.warning,
  },
  fillError: {
    backgroundColor: theme.error,
  },
});
