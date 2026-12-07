/** `TeamContext`: the size cap, and committing only what a prompt took. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TeamContext } from "../../../src/server/team-context.ts";

describe("TeamContext", () => {
  it("drops the oldest entries over the cap and truncates one longer than it", () => {
    const c = new TeamContext(10);
    assert.equal(c.take(), undefined);
    c.add("aaaa");
    c.add("bbbb");
    c.add("cccc");
    assert.equal(c.take()?.text, "[1 earlier team chat message omitted]\n\nbbbb\n\ncccc");
    c.add("x".repeat(20));
    assert.equal(c.take()?.text, `[3 earlier team chat messages omitted]\n\n${"x".repeat(9)}…`);
  });

  it("keeps entries added after take() when that take commits", () => {
    const c = new TeamContext(10);
    c.add("aaaa");
    const taken = c.take();
    c.add("bbbb");
    c.add("cccc"); // over the cap: drops "aaaa", which the taken block already holds
    taken?.commit();
    assert.equal(c.take()?.text, "bbbb\n\ncccc");
    c.add("dddd"); // drops "bbbb", never taken
    const next = c.take();
    next?.commit();
    assert.equal(c.take(), undefined);
    c.add("eeee");
    assert.equal(c.take()?.text, "eeee");
  });
});
