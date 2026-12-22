/** Unit tests for the launch form's recent directories. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchRecentDirs, recentDirs } from "../../../../../src/web/features/start/recent-dirs.ts";

const session = (cwd: string, updatedAt: number, hostname = "box") => ({
  cwd,
  displayCwd: cwd.replace("/home/me", "~"),
  hostname,
  updatedAt,
});

describe("recentDirs", () => {
  it("lists distinct directories on the server host, newest first", () => {
    const sessions = [
      session("/home/me/a", 1),
      session("/home/me/b", 3),
      session("/home/me/a", 5),
      session("/home/me/remote", 9, "other"),
    ];
    assert.deepEqual(
      recentDirs(sessions, "box", 5).map((d) => d.displayCwd),
      ["~/a", "~/b"],
    );
    assert.deepEqual(recentDirs(sessions, "box", 1).length, 1);
    assert.deepEqual(recentDirs(sessions, undefined, 5), []);
  });
});

describe("matchRecentDirs", () => {
  const dirs = [
    { cwd: "/home/me/hobby/botdepot", displayCwd: "~/hobby/botdepot" },
    { cwd: "/srv/site", displayCwd: "/srv/site" },
  ];

  it("matches by substring until a slash is typed, then by prefix", () => {
    assert.deepEqual(
      matchRecentDirs(dirs, "bot").map((d) => d.cwd),
      ["/home/me/hobby/botdepot"],
    );
    assert.deepEqual(
      matchRecentDirs(dirs, "~/").map((d) => d.cwd),
      ["/home/me/hobby/botdepot"],
    );
    assert.deepEqual(
      matchRecentDirs(dirs, "/srv/").map((d) => d.cwd),
      ["/srv/site"],
    );
    assert.equal(matchRecentDirs(dirs, "").length, 2);
  });

  it("leaves out the directory already typed", () => {
    assert.deepEqual(matchRecentDirs(dirs, "/srv/site/"), []);
  });
});
