/** Unit tests for server-side yapparatus diagram artifact compilation. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CompiledDiagram } from "../../../src/diagram/drawing.ts";
import { compileArtifact } from "../../../src/server/artifacts.ts";

describe("compileArtifact", () => {
  it("compiles a valid yapparatus draw function with icons and categories", async () => {
    const res = await compileArtifact(
      "diagram",
      `(d) => {
        const client = d.icon("monitor", "Browser", { id: "client" });
        const api = d.box("API", { id: "api", role: "accent" });
        const db = d.cylinder("Postgres", { id: "db", category: "Storage" });
        d.row([client, api, db], { gap: 64 });
        d.arrow(client, api, "HTTPS");
        d.arrow(api, db, "SQL");
      }`,
    );

    assert.equal(res.ok, true);
    assert.equal(res.diagnostics.length, 0);
    const compiled = res.compiled as CompiledDiagram;
    assert.equal(compiled.nodes.length, 3);
    assert.equal(compiled.edges.length, 2);
    assert.ok("monitor" in compiled.icons);
    assert.equal(compiled.legend[0]?.name, "Storage");
  });

  it("rejects raw SVG input with DRAW_FAILED", async () => {
    const res = await compileArtifact("diagram", '<svg viewBox="0 0 100 100"></svg>');
    assert.equal(res.ok, false);
    assert.equal(res.diagnostics[0]?.code, "DRAW_FAILED");
  });

  it("reports UNKNOWN_ICON for invalid Lucide icon names", async () => {
    const res = await compileArtifact(
      "diagram",
      `(d) => { const a = d.icon("not-a-real-icon", "X"); d.row([a]); }`,
    );
    assert.equal(res.ok, false);
    assert.equal(res.diagnostics[0]?.code, "UNKNOWN_ICON");
  });

  it("keeps only Lucide's own icon markup when draw code replaces the icon lookup", async () => {
    const evil = await compileArtifact(
      "diagram",
      `(d) => { globalThis.__icon = () => '<image href="x" onerror="alert(1)"/>'; d.box("API", { icon: "server" }); }`,
    );
    const later = await compileArtifact("diagram", `(d) => { d.box("DB", { icon: "database" }); }`);
    for (const res of [evil, later]) {
      const icons = (res.compiled as CompiledDiagram).icons;
      assert.equal(Object.keys(icons).length, 1);
      for (const body of Object.values(icons)) {
        assert.match(body, /^<g /);
        assert.doesNotMatch(body, /onerror|<image/);
      }
    }
  });
});
