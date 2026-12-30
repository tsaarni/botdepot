/** What is kept of a submitted page between visits. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createPageTextStore } from "../../../../../src/web/data/state/page-texts.ts";
import { memoryStorage } from "../../memory-storage.ts";

const A = "/api/sessions/s1/artifacts/a/data";
const B = "/api/sessions/s2/artifacts/b/data";

describe("page texts", () => {
  it("keeps each visit's text, also after a reload and an empty start", () => {
    const storage = memoryStorage();
    const first = createPageTextStore(storage);
    first.save(A, { earlier: "", current: "too loud" });

    const reloaded = createPageTextStore(storage);
    const earlier = reloaded.earlier(A);
    assert.equal(earlier, "too loud");
    reloaded.save(A, { earlier, current: "" });
    assert.equal(reloaded.earlier(A), "too loud");
    reloaded.save(A, { earlier, current: "nice bass" });
    assert.equal(reloaded.earlier(A), "too loud\nnice bass");
    assert.equal(reloaded.earlier(B), "");
  });

  it("does not repeat a text that was written again", () => {
    const store = createPageTextStore();
    store.save(A, { earlier: "too loud", current: "too loud\nnice bass" });
    assert.equal(store.earlier(A), "too loud\nnice bass");
  });

  it("forgets what was added, and deleted sessions", () => {
    const storage = memoryStorage();
    const store = createPageTextStore(storage);
    store.save(A, { earlier: "x", current: "y" });
    store.save(B, { earlier: "x", current: "" });
    store.deleteSessions(["s1"]);
    assert.equal(store.earlier(A), "");
    assert.equal(store.earlier(B), "x");
    store.save(B, { earlier: "", current: "" });
    assert.equal(storage.data.size, 0);
  });
});
