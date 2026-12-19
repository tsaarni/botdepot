/** Unit tests for server-side diagram artifact compilation. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isSvgDiagram } from "../../../src/diagram-next/svg-diagram.ts";
import { compileArtifact } from "../../../src/server/artifacts.ts";

describe("compileArtifact", () => {
  it("compiles a JSON source painted with theme variables", () => {
    const res = compileArtifact(
      "diagram",
      '{"nodes": {"api": "API", "db": {"cylinder": "Postgres"}}, "edges": ["api -> db: SQL"]}',
    );
    assert.equal(res.ok, true);
    assert.ok(isSvgDiagram(res.compiled));
    assert.match(res.compiled.svg, /data-id="api-&gt;db"/);
    assert.match(res.compiled.svg, /var\(--diagram-text\)/);
    assert.deepEqual(res.compiled.ends["api->db"], ["api", "db"]);
    assert.equal(res.compiled.labels.db, "Postgres");
  });

  it("rejects a source that is not JSON", () => {
    const res = compileArtifact("diagram", '<svg viewBox="0 0 100 100"></svg>');
    assert.equal(res.ok, false);
    assert.equal(res.diagnostics[0]?.code, "json");
  });
});
