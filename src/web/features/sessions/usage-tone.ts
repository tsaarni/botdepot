/** `usageTone`, when the use of a limit shows as a warning. */
import type { MeterTone } from "../../ui/meter.tsx";

/** From this share of a limit, its meter has the warning color. */
const WARNING_SHARE = 0.8;

/** The tone for a share from 0 to 1. Whether a limit is exceeded is for the caller to say. */
export function usageTone(share: number): MeterTone {
  return share >= WARNING_SHARE ? "warning" : "normal";
}
