/** Unit tests for ordering and grouping sessions in the sessions drawer. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionInfo } from "../../../../../src/protocol/ws-ui.ts";
import {
  groupSessionsByDirectory,
  groupSessionsByTime,
  primaryHost,
  splitDirectory,
} from "../../../../../src/web/features/sessions/session-groups.ts";

function session(
  id: string,
  cwd: string,
  updatedAt = 0,
  hostname?: string,
  createdAt = updatedAt,
): SessionInfo {
  return {
    id,
    title: id,
    name: id,
    cwd,
    displayCwd: cwd,
    command: "agent",
    args: [],
    hostname,
    status: "idle",
    createdAt,
    updatedAt,
  };
}

describe("groupSessionsByDirectory", () => {
  it("orders groups and sessions alphabetically regardless of any time", () => {
    const groups = groupSessionsByDirectory([
      session("c", "/home/u/web", 100, undefined, 1),
      session("b", "/home/u/api", 2, undefined, 2),
      session("a", "/home/u/web", 3, undefined, 3),
      session("d", "/home/u/Zed", 4, undefined, 4),
    ]);
    assert.deepEqual(
      groups.map((g) => [g.label, g.sessions.map((s) => s.id)]),
      [
        ["api", ["b"]],
        ["web", ["a", "c"]],
        ["Zed", ["d"]],
      ],
    );
  });

  it("separates hosts and names only the hosts other than the primary one", () => {
    const groups = groupSessionsByDirectory(
      [
        session("a", "/home/u/web", 3, "laptop"),
        session("b", "/home/u/web", 2, "laptop"),
        session("c", "/home/u/web", 1, "devbox"),
      ].map((s) => ({ ...s, displayCwd: "~/web" })),
    );
    assert.deepEqual(
      groups.map((g) => g.detail),
      ["~", "devbox:~"],
    );
  });
});

describe("groupSessionsByTime", () => {
  it("puts sessions newest first under day buckets", () => {
    const now = new Date(2026, 10, 29, 12).getTime();
    const day = 24 * 60 * 60 * 1000;
    const groups = groupSessionsByTime(
      [
        session("old", "/x", now - 30 * day),
        session("today", "/x", now - 1000),
        session("yesterday", "/x", now - day),
        session("week", "/x", now - 3 * day),
      ],
      now,
    );
    assert.deepEqual(
      groups.map((g) => [g.label, g.sessions.map((s) => s.id)]),
      [
        ["Today", ["today"]],
        ["Yesterday", ["yesterday"]],
        ["This week", ["week"]],
        ["Older", ["old"]],
      ],
    );
  });

  it("keeps snapshotted order when pinnedUpdatedAt is provided", () => {
    const now = new Date(2026, 10, 29, 12).getTime();
    const pinned = new Map([
      ["a", now - 5000],
      ["b", now - 1000],
    ]);
    // Session "a" became newer after the drawer opened, and "c" is brand new.
    const groups = groupSessionsByTime(
      [session("a", "/x", now - 100), session("b", "/x", now - 1000), session("c", "/x", now - 50)],
      now,
      pinned,
    );
    assert.deepEqual(
      groups.map((g) => [g.label, g.sessions.map((s) => s.id)]),
      [["Today", ["c", "b", "a"]]],
    );
  });
});

describe("primaryHost", () => {
  it("picks the most common host", () => {
    assert.equal(
      primaryHost([
        session("a", "/", 0, "x"),
        session("b", "/", 0, "y"),
        session("c", "/", 0, "y"),
      ]),
      "y",
    );
    assert.equal(primaryHost([session("a", "/")]), undefined);
  });
});

describe("splitDirectory", () => {
  it("splits a ~ path into its last segment and up to two parents", () => {
    assert.deepEqual(splitDirectory("~/hobby/web-agent"), { name: "web-agent", parent: "~/hobby" });
    assert.deepEqual(splitDirectory("~/a/b/c/repo"), { name: "repo", parent: "~/…/b/c" });
    assert.deepEqual(splitDirectory("~/x"), { name: "x", parent: "~" });
    assert.deepEqual(splitDirectory("~"), { name: "~", parent: "" });
  });

  it("shows other paths from the root", () => {
    assert.deepEqual(splitDirectory("/Users/dev/web"), { name: "web", parent: "/Users/dev" });
    assert.deepEqual(splitDirectory("/srv/a/b/c/repo"), { name: "repo", parent: "/…/b/c" });
    assert.deepEqual(splitDirectory("/srv"), { name: "srv", parent: "/" });
    assert.deepEqual(splitDirectory("/"), { name: "/", parent: "" });
  });
});
