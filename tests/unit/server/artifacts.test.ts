/** Unit tests for server-side diagram artifact compilation. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isSvgDiagram } from "../../../src/diagram-next/svg-diagram.ts";
import { compileArtifact } from "../../../src/server/artifacts.ts";
import { stepTextTree } from "../../../src/server/markdown.ts";

describe("compileArtifact", () => {
  it("compiles a JSON source painted with theme variables", async () => {
    const res = await compileArtifact(
      "diagram",
      '{"nodes": {"api": "API", "db": {"cylinder": "Postgres"}}, "edges": ["api -> db: SQL"]}',
      stepTextTree,
    );
    assert.equal(res.ok, true);
    assert.ok(isSvgDiagram(res.compiled));
    assert.match(res.compiled.svg, /data-id="api-&gt;db"/);
    assert.match(res.compiled.svg, /var\(--diagram-text\)/);
    assert.deepEqual(res.compiled.ends["api->db"], ["api", "db"]);
    assert.equal(res.compiled.labels.db, "Postgres");
  });

  it("renders each step's text as Markdown", async () => {
    const res = await compileArtifact(
      "diagram",
      JSON.stringify({
        nodes: { api: "API" },
        steps: [{ focus: "api", text: "The `api` answers." }],
        build: true,
      }),
      stepTextTree,
    );
    assert.ok(isSvgDiagram(res.compiled));
    assert.equal(res.compiled.build, true);
    assert.deepEqual(res.compiled.steps[0]?.focus, ["api"]);
    assert.match(JSON.stringify(res.compiled.steps[0]?.tree), /"tagName":"code"/);
  });

  it("rejects a source that is not JSON", async () => {
    const res = await compileArtifact("diagram", '<svg viewBox="0 0 100 100"></svg>', stepTextTree);
    assert.equal(res.ok, false);
    assert.equal(res.diagnostics[0]?.code, "json");
  });
});
