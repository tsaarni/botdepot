/** The text for a session's cost: `0.04 credits`, `1.20 USD`. */
import type { UsageInfo } from "../protocol/ws-ui.ts";

/** The amount with two decimals, or three below 0.01 so a small cost does not read as zero. */
export function costAmount(cost: NonNullable<UsageInfo["cost"]>): string {
  return cost.amount.toFixed(cost.amount > 0 && cost.amount < 0.01 ? 3 : 2);
}

/** The amount and its unit: `0.04 credits`. */
export function costLabel(cost: NonNullable<UsageInfo["cost"]>): string {
  return `${costAmount(cost)} ${cost.unit}`;
}
