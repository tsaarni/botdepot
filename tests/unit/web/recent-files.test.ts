/** Unit tests for the composer's recent files. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createRecentFileStore,
  matchRecentFiles,
  mentionPath,
  mentionText,
  RECENT_FILES_LIMIT,
  sentMentions,
} from "../../../src/web/recent-files.ts";
import type { KeyValueStorage } from "../../../src/web/stored-value.ts";

function memoryStorage(): KeyValueStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

describe("createRecentFileStore", () => {
  it("keeps paths per host, newest first, up to the limit, across reloads", () => {
    const storage = memoryStorage();
    const store = createRecentFileStore(storage);
    store.record("box", ["~/a.ts", "~/b.ts"], 1);
    store.record("box", ["~/a.ts"], 2);
    store.record("other", ["/c.ts"], 3);
    const reloaded = createRecentFileStore(storage);
    assert.deepEqual(
      reloaded.list("box").map((f) => f.path),
      ["~/a.ts", "~/b.ts"],
    );
    assert.deepEqual(
      reloaded.list("other").map((f) => f.path),
      ["/c.ts"],
    );
    store.record(
      "box",
      Array.from({ length: RECENT_FILES_LIMIT + 5 }, (_, i) => `/f${i}`),
    );
    assert.equal(store.list("box").length, RECENT_FILES_LIMIT);
  });
});

describe("mentionPath and mentionText", () => {
  it("resolves mentions to host paths and back", () => {
    assert.equal(mentionPath("~/proj", "src/a.ts"), "~/proj/src/a.ts");
    assert.equal(mentionPath("~/proj", "./src/../b/"), "~/proj/b/");
    assert.equal(mentionPath("~/proj", "../other/x.md"), "~/other/x.md");
    assert.equal(mentionPath("/srv/app", "/etc/hosts"), "/etc/hosts");
    assert.equal(mentionPath("~", "../../x"), undefined);
    assert.equal(mentionText("~/proj", "~/proj/src/a.ts"), "src/a.ts");
    assert.equal(mentionText("~/proj", "~/project/a.ts"), "~/project/a.ts");
  });
});

describe("matchRecentFiles", () => {
  const files = [
    { path: "~/notes/plan.md", usedAt: 3 },
    { path: "~/proj/src/server.ts", usedAt: 2 },
    { path: "~/proj/src/web/app.tsx", usedAt: 1 },
  ];
  const paths = (query: string) => matchRecentFiles(files, "~/proj", query).map((f) => f.path);

  it("matches any part of the path, file names first, until a slash", () => {
    assert.deepEqual(
      paths(""),
      files.map((f) => f.path),
    );
    assert.deepEqual(paths("SERV"), ["~/proj/src/server.ts"]);
    assert.deepEqual(paths("p"), [
      "~/notes/plan.md",
      "~/proj/src/web/app.tsx",
      "~/proj/src/server.ts",
    ]);
  });

  it("matches the start of the path or mention text after a slash", () => {
    assert.deepEqual(paths("src/w"), ["~/proj/src/web/app.tsx"]);
    assert.deepEqual(paths("~/no"), ["~/notes/plan.md"]);
    assert.deepEqual(paths("src/server.ts"), []);
  });
});

describe("sentMentions", () => {
  it("keeps picked mentions still in the text", () => {
    const picked = new Set(["src/a.ts", "src/", "b.md"]);
    assert.deepEqual(sentMentions("see @src/a.ts and @src/a.ts, @c.ts", picked), ["src/a.ts"]);
  });
});
