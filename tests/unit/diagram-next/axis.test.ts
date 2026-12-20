/** Chart axes: x values as written, nice ticks, and time ticks that land on round times. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { niceScale, readX, type XAxis, xLabel, xTicks } from "../../../src/diagram-next/axis.ts";

const axis = (x: unknown) => readX(x) as XAxis;

test("x reads numbers, ranges, clock times, dates, and categories, and explains the rest", () => {
  assert.deepEqual(axis({ from: 0, to: 1, every: 0.1 }).values.at(-1), 1);
  assert.equal(axis({ from: 0, to: 1, every: 0.1 }).values.length, 11);
  assert.deepEqual(axis(["14:00", "14:30:15"]).values, [50400, 52215]);
  assert.equal(axis({ from: "14:00", to: "15:00", every: "5m" }).values.length, 13);
  const d = axis(["2026-01-31T14:00+02:00", "2026-02-01T14:00+02:00"]);
  assert.equal(d.offset, 7200);
  assert.equal(xLabel(d, d.values[0] as number), "Jan 31, 2026 14:00");
  assert.deepEqual(axis(["p50", "p99"]).names, ["p50", "p99"]);
  assert.match(readX([1, "14:00"]) as string, /mixes/);
  assert.match(readX([2, 1]) as string, /increase/);
  assert.match(readX({ from: 0, to: 10 }) as string, /every/);
  assert.match(readX(["2026-13-01", "2026-12-01"]) as string, /no date/);
  assert.match(readX({ from: "2026-02-30", to: "2026-03-01", every: "1d" }) as string, /no date/);
});

test("value scales widen to round ends with 1, 2, or 5 steps", () => {
  assert.deepEqual(niceScale(0.03, 1.27, 4), {
    lo: 0,
    hi: 1.5,
    step: 0.5,
    ticks: [0, 0.5, 1, 1.5],
  });
  assert.deepEqual(niceScale(5, 5, 2).ticks, [4.5, 5, 5.5]);
});

test("time ticks land on round times, with the date where the day changes", () => {
  const clock = axis({ from: "14:03", to: "16:00", every: "1m" });
  const labels = xTicks(clock, clock.values[0] as number, clock.values.at(-1) as number, 8).map(
    (t) => t.label,
  );
  assert.deepEqual(labels, [
    "14:15",
    "14:30",
    "14:45",
    "15:00",
    "15:15",
    "15:30",
    "15:45",
    "16:00",
  ]);
  const days = axis({ from: "2026-01-31T18:00Z", to: "2026-02-01T06:00Z", every: "1h" });
  const night = xTicks(days, days.values[0] as number, days.values.at(-1) as number, 4);
  assert.deepEqual(
    night.map((t) => t.label),
    ["18:00", "21:00", "Feb 1", "03:00", "06:00"],
  );
  const year = axis({ from: "2026-01-01", to: "2026-12-31", every: "1d" });
  const months = xTicks(year, year.values[0] as number, year.values.at(-1) as number, 4);
  assert.deepEqual(
    months.map((t) => t.label),
    ["2026", "Apr", "Jul", "Oct"],
  );
});
