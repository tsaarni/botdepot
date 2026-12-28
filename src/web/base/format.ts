/** How numbers, times, and states read in the UI: sizes, token counts, costs, start times, tool payloads, the wrap button. */
import type { UsageInfo } from "../../protocol/ws-ui.ts";

/** A count with its noun: `1 prompt`, `3 prompts`. */
export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** A size in bytes as `512 B`, `3.4 KB`, or `12.0 MB`. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** A compact token count: `812`, `84k`, `1.2M`. */
export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/** The amount with two decimals, or three below 0.01 so a small cost does not read as zero. */
export function costAmount(cost: NonNullable<UsageInfo["cost"]>): string {
  return cost.amount.toFixed(cost.amount > 0 && cost.amount < 0.01 ? 3 : 2);
}

/** The amount and its unit: `0.04 credits`. */
export function costLabel(cost: NonNullable<UsageInfo["cost"]>): string {
  return `${costAmount(cost)} ${cost.unit}`;
}

/** A start time: `14:02` today, otherwise `Nov 27, 14:02`. */
export function formatStart(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (new Date(now).toDateString() === d.toDateString()) return time;
  return `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${time}`;
}

/** What the wrap button does next. */
export const wrapLabel = (wrap: boolean) => (wrap ? "Unwrap lines" : "Wrap lines");

/** A tool payload as text: strings as they are, anything else as indented JSON. */
export function formatPayload(value: unknown): string {
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}
