/** Chart data on the server: what a chart may read where, and the data artifacts kept for it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ArtifactEntry, TimelineItem } from "../../../../src/protocol/ws-ui.ts";
import type { SessionFileProvider } from "../../../../src/server/base/host-rpc.ts";
import { usedFiles } from "../../../../src/server/conversation/conversation-archive.ts";
import { dataReader } from "../../../../src/server/documents/chart-data.ts";

const errorOf = (r: unknown) => (r as { error?: string }).error ?? "";

test("charts read artifacts of their session, and paths only beside an .mdx file", async () => {
  const readArtifact = (sessionId: string, id: string) =>
    sessionId === "s1" && id === "run" ? Buffer.from("t,v\n0,1\n") : null;
  const reply = dataReader({ sessionId: "s1", readArtifact });
  assert.deepEqual(await reply("artifact:run"), { text: "t,v\n0,1\n" });
  assert.match(errorOf(await reply("artifact:gone")), /no file artifact/);
  assert.match(errorOf(await reply("run.csv")), /reads only artifacts/);
  const asked: string[] = [];
  const provider = {
    read: async (filePath: string) => {
      asked.push(filePath);
      return { data: new TextEncoder().encode("t\n0\n") };
    },
  } as unknown as SessionFileProvider;
  const mdx = dataReader({ sessionId: "s1", readArtifact, files: { provider, dir: "/w/docs" } });
  assert.deepEqual(await mdx("../data/run.csv"), { text: "t\n0\n" });
  assert.deepEqual(asked, ["/w/data/run.csv"]);
});

test("a kept chart keeps the data artifacts its source names", () => {
  const chart = {
    kind: "diagram",
    id: "cpu",
    source: JSON.stringify({
      nodes: { c: { chart: { series: { a: "v" } }, data: "artifact:run" } },
    }),
    updatedAt: 0,
  } as ArtifactEntry;
  const reply = { kind: "agent_message", text: '<Diagram id="cpu" />' } as TimelineItem;
  const used = usedFiles("s1", [reply], [chart], 10, 20);
  assert.deepEqual(used.artifactIds.sort(), ["cpu", "run"]);
});
