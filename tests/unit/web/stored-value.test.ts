/** Unit tests for values kept in browser storage. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createStoredValue, type KeyValueStorage } from "../../../src/web/stored-value.ts";

function memoryStorage(initial: Record<string, string> = {}): KeyValueStorage & {
  data: Map<string, string>;
} {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

const parseCount = (raw: unknown) => (typeof raw === "number" ? raw : 0);

describe("createStoredValue", () => {
  it("parses stored JSON and falls back on missing or malformed values", () => {
    assert.equal(createStoredValue(memoryStorage({ k: "3" }), "k", parseCount).get(), 3);
    assert.equal(createStoredValue(memoryStorage(), "k", parseCount).get(), 0);
    assert.equal(createStoredValue(memoryStorage({ k: "{bad" }), "k", parseCount).get(), 0);
    assert.equal(createStoredValue(memoryStorage({ k: '"x"' }), "k", parseCount).get(), 0);
  });

  it("writes JSON, removes empty values, and notifies subscribers", () => {
    const storage = memoryStorage();
    const value = createStoredValue(storage, "k", parseCount, (n) => n === 0);
    let calls = 0;
    const unsubscribe = value.subscribe(() => calls++);

    value.set(5);
    assert.equal(storage.data.get("k"), "5");
    assert.equal(createStoredValue(storage, "k", parseCount).get(), 5);

    value.set(0);
    assert.equal(storage.data.has("k"), false);
    assert.equal(calls, 2);
    unsubscribe();
  });

  it("keeps the value in memory when storage throws", () => {
    const broken: KeyValueStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota exceeded");
      },
      removeItem: () => {},
    };
    const value = createStoredValue(broken, "k", parseCount);
    assert.equal(value.get(), 0);
    value.set(7);
    assert.equal(value.get(), 7);
  });
});
