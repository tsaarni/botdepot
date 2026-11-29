/** Unit tests for showing host paths with the home directory as `~`. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tildePath } from "../../../src/shared/host-fs.ts";

describe("tildePath", () => {
  it("shows paths under the home directory with ~ and leaves others absolute", () => {
    assert.equal(tildePath("/Users/dev/hobby/web-agent", "/Users/dev"), "~/hobby/web-agent");
    assert.equal(tildePath("/Users/dev", "/Users/dev/"), "~");
    assert.equal(tildePath("/Users/devx/a", "/Users/dev"), "/Users/devx/a");
    assert.equal(tildePath("/srv/app", undefined), "/srv/app");
  });
});
