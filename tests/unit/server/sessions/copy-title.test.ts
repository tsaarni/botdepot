/** Unit tests for the names of session copies. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { copyTitle } from "../../../../src/server/sessions/copy-title.ts";

describe("copyTitle", () => {
  it("names the first copy, then numbers the next ones", () => {
    assert.equal(copyTitle("Base", new Set(["Base"])), "Base (copy)");
    assert.equal(copyTitle("Base", new Set(["Base", "Base (copy)"])), "Base (copy 2)");
    assert.equal(
      copyTitle("Base", new Set(["Base (copy)", "Base (copy 2)", "Base (copy 3)"])),
      "Base (copy 4)",
    );
  });
});
