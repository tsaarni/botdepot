/** Chart data: the four table formats, and the data references of a diagram source. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { dataRefs, parseTable, type Table } from "../../../src/diagram-next/data.ts";

const columns = (text: string) =>
  Object.fromEntries((parseTable(text) as Table).columns) as Record<string, unknown[]>;

test("tables read from CSV, TSV, JSON records, and JSON Lines", () => {
  assert.deepEqual(columns('name,"p 99"\r\n"a, b",1.5\n"say ""hi""",\n\nc,NaN\n'), {
    name: ["a, b", 'say "hi"', "c"],
    "p 99": [1.5, null, null],
  });
  assert.deepEqual(columns("t\tv\n14:00\t2\n"), { t: ["14:00"], v: [2] });
  assert.deepEqual(columns('[{"t": 0, "v": 1}, {"t": 5, "w": "x"}]'), {
    t: [0, 5],
    v: [1, null],
    w: [null, "x"],
  });
  assert.deepEqual(columns('{"t": 0}\n\n{"t": 1}\n'), { t: [0, 1] });
  assert.match(parseTable("[1, 2]") as string, /record 1 is no object/);
  assert.match(parseTable("{nope") as string, /is no JSON/);
  assert.match(parseTable("a,b\n") as string, /no rows/);
});

test("data references are what chart series read, from themselves, their panel, or the chart", () => {
  const source = JSON.stringify({
    nodes: {
      c: {
        chart: [
          { data: "b.csv", series: { x: { data: "artifact:c", y: "v" }, y: "w" } },
          { series: { z: "u" } },
        ],
        data: "artifact:a",
      },
      e: { chart: { data: "unused.csv", series: { z: { data: "artifact:c", y: "u" } } } },
      d: { box: "Not a chart", data: "ignored" },
    },
  });
  assert.deepEqual(dataRefs(source), ["artifact:c", "b.csv", "artifact:a"]);
  assert.deepEqual(dataRefs("{"), []);
  assert.deepEqual(
    dataRefs(
      '```json\n// run\n{"nodes": {"c": {"chart": {"series": {"v": "v"}}, "data": "a.csv",},},}\n```',
    ),
    ["a.csv"],
  );
});
