/** Unit tests for `artifact:<id>` references and artifact data URLs. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  artifactDataUrl,
  parseArtifactHref,
} from "../../../../../src/web/views/markdown/artifact-links.ts";

describe("artifact links", () => {
  it("parses artifact:<id> and ignores other sources", () => {
    assert.equal(parseArtifactHref("artifact:logo-mockups"), "logo-mockups");
    assert.equal(parseArtifactHref(" artifact:a.b "), "a.b");
    assert.equal(parseArtifactHref("artifact:"), undefined);
    assert.equal(parseArtifactHref("https://x/artifact:y"), undefined);
    assert.equal(parseArtifactHref(undefined), undefined);
  });

  it("builds the data URL with the revision", () => {
    assert.equal(
      artifactDataUrl("s 1", { id: "shot", rev: 3 }),
      "/api/sessions/s%201/artifacts/shot/data?rev=3",
    );
  });
});
