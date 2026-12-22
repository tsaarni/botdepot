/** Unit tests for semver comparison and npm update checks (`src/web/features/sessions/version-check.ts`). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  compareVersions,
  pickLatestVersion,
} from "../../../../../src/web/features/sessions/version-check.ts";

describe("compareVersions", () => {
  it("orders numeric versions and prerelease tags per semver", () => {
    assert.ok(compareVersions("0.1.0-alpha.5", "0.1.0-alpha.6") < 0);
    assert.ok(compareVersions("0.1.0-alpha.6", "0.1.0-alpha.10") < 0);
    assert.ok(compareVersions("0.1.0-alpha.10", "0.1.0") < 0);
    assert.ok(compareVersions("0.1.0", "0.2.0") < 0);
    assert.equal(compareVersions("0.1.0-alpha.5", "0.1.0-alpha.5"), 0);
  });
});

describe("pickLatestVersion", () => {
  const registry = {
    "dist-tags": { latest: "0.1.0" },
    versions: {
      "0.1.0-alpha.5": {},
      "0.1.0-alpha.6": {},
      "0.1.0": {},
      "0.2.0-alpha.1": {},
    },
  };

  it("checks all versions including prereleases when running a prerelease build", () => {
    assert.equal(pickLatestVersion("0.1.0-alpha.5", registry), "0.2.0-alpha.1");
  });

  it("follows dist-tags.latest when running a stable build", () => {
    assert.equal(pickLatestVersion("0.1.0", registry), "0.1.0");
  });
});
