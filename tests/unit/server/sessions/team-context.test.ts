/** `TeamContext`: the size cap, and committing only what a prompt took. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TeamContext } from "../../../../src/server/sessions/team-context.ts";

const post = (body: string) => ({ from: "@a", sessionId: "s1", to: "user", body });
const frame = (body: string) =>
  `<botdepot-team-msg from="@a" session_id="s1" to="user">\n${body}\n</botdepot-team-msg>`;

describe("TeamContext", () => {
  it("drops the oldest posts over the cap and shortens a longer body inside its frame", () => {
    const c = new TeamContext(100);
    assert.equal(c.take(), undefined);
    c.add(post("aaaa"));
    c.add(post("bbbb"));
    assert.equal(c.take()?.text, `<!-- 1 earlier team post omitted -->\n\n${frame("bbbb")}`);
    c.add(post("x".repeat(200)));
    assert.equal(
      c.take()?.text,
      `<!-- 2 earlier team posts omitted -->\n\n${frame(`${"x".repeat(99)}…`)}`,
    );
  });

  it("keeps posts added after take() when that take commits", () => {
    const c = new TeamContext(100);
    c.add(post("aaaa"));
    const taken = c.take();
    c.add(post("bbbb")); // over the cap: drops "aaaa", which the taken block already holds
    taken?.commit();
    assert.equal(c.take()?.text, frame("bbbb"));
    c.add(post("cccc")); // drops "bbbb", never taken
    const next = c.take();
    next?.commit();
    assert.equal(c.take(), undefined);
    c.add(post("dddd"));
    assert.equal(c.take()?.text, frame("dddd"));
  });
});
