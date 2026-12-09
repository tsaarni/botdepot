/** Unit tests for per-session composer draft persistence. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PromptAttachment, PromptReference } from "../../../src/protocol/ws-ui.ts";
import { createComposerDraftStore } from "../../../src/web/composer-drafts.ts";
import type { KeyValueStorage } from "../../../src/web/stored-value.ts";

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

const sampleAttachment: PromptAttachment = {
  id: "att-1.png",
  mimeType: "image/png",
  name: "shot.png",
  size: 1024,
};

const sampleQuote: PromptReference = {
  kind: "quote",
  text: "quoted reply",
  source: "reply",
};

describe("createComposerDraftStore", () => {
  it("edits a sent prompt in place of the draft and brings the draft back, across reloads", () => {
    const storage = memoryStorage();
    const store = createComposerDraftStore(storage);
    store.saveText("s1", "unsent");
    store.startEdit("s1", "p1", { text: "sent", attachments: [sampleAttachment], references: [] });
    store.startEdit("s1", "p2", { text: "sent later", attachments: [], references: [] });

    const reloaded = createComposerDraftStore(storage);
    assert.equal(reloaded.load("s1").text, "sent later");
    assert.equal(reloaded.load("s1").editing?.itemId, "p2");
    reloaded.cancelEdit("s1");
    assert.deepEqual(reloaded.load("s1"), { text: "unsent", attachments: [], references: [] });

    reloaded.startEdit("s1", "p1", { text: "sent", attachments: [], references: [] });
    reloaded.clear("s1");
    assert.equal(storage.data.size, 0);
  });

  it("returns an empty draft for an unknown session", () => {
    const store = createComposerDraftStore(memoryStorage());
    assert.deepEqual(store.load("missing"), { text: "", attachments: [], references: [] });
  });

  it("keeps text and attachments per session across store reloads", () => {
    const storage = memoryStorage();
    const store = createComposerDraftStore(storage);

    store.saveText("s1", "first draft");
    store.saveText("s2", "second draft");
    store.appendAttachment("s1", sampleAttachment);
    store.saveReferences("s2", [sampleQuote]);

    assert.deepEqual(store.load("s1"), {
      text: "first draft",
      attachments: [sampleAttachment],
      references: [],
    });
    assert.deepEqual(store.load("s2"), {
      text: "second draft",
      attachments: [],
      references: [sampleQuote],
    });

    // A fresh store over the same storage restores both drafts.
    const reloaded = createComposerDraftStore(storage);
    assert.deepEqual(reloaded.load("s1"), {
      text: "first draft",
      attachments: [sampleAttachment],
      references: [],
    });
    assert.deepEqual(reloaded.load("s2"), {
      text: "second draft",
      attachments: [],
      references: [sampleQuote],
    });
  });

  it("removes empty entries and clears storage when no drafts remain", () => {
    const storage = memoryStorage();
    const store = createComposerDraftStore(storage);

    store.saveText("s1", "hello");
    assert.equal(storage.data.size, 1);

    store.saveText("s1", "");
    assert.deepEqual(store.load("s1"), { text: "", attachments: [], references: [] });
    assert.equal(storage.data.size, 0);
  });

  it("clears a session draft and deletes multiple drafts", () => {
    const storage = memoryStorage();
    const store = createComposerDraftStore(storage);

    store.saveText("s1", "one");
    store.saveText("s2", "two");
    store.saveText("s3", "three");

    store.clear("s1");
    assert.deepEqual(store.load("s1"), { text: "", attachments: [], references: [] });

    store.deleteMany(["s2", "s3"]);
    assert.deepEqual(store.load("s2"), { text: "", attachments: [], references: [] });
    assert.deepEqual(store.load("s3"), { text: "", attachments: [], references: [] });
    assert.equal(storage.data.size, 0);
  });

  it("keeps drafts in memory even when storage throws and ignores malformed JSON", () => {
    const broken: KeyValueStorage = {
      getItem: () => "{not json",
      setItem: () => {
        throw new Error("quota exceeded");
      },
      removeItem: () => {
        throw new Error("quota exceeded");
      },
    };
    const store = createComposerDraftStore(broken);
    assert.deepEqual(store.load("s1"), { text: "", attachments: [], references: [] });

    store.saveText("s1", "still works");
    assert.deepEqual(store.load("s1"), { text: "still works", attachments: [], references: [] });
  });
});
