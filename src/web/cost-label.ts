/** The text for a session's cost: `0.04 credits`, `1.20 USD`. */
import type { UsageInfo } from "../protocol/ws-ui.ts";

/** `cost` with two decimals, or three below 0.01 so a small cost does not read as zero. */
export function costLabel(cost: NonNullable<UsageInfo["cost"]>): string {
  const digits = cost.amount > 0 && cost.amount < 0.01 ? 3 : 2;
  return `${cost.amount.toFixed(digits)} ${cost.unit}`;
}
