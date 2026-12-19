/** `formatStart`, how a session or conversation shows when it started. */

/** A start time: `14:02` today, otherwise `Nov 27, 14:02`. */
export function formatStart(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (new Date(now).toDateString() === d.toDateString()) return time;
  return `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${time}`;
}
