/** `newSessionId` and `sessionAvatar`: new sessions get avatars no existing session has. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { newSessionId } from "../../../src/server/session-id.ts";
import { AVATAR_COUNT, avatarKey, sessionAvatar } from "../../../src/shared/session-avatar.ts";

describe("newSessionId", () => {
  it("gives each new session an unused avatar until all are taken", () => {
    const ids: string[] = [];
    for (let i = 0; i < AVATAR_COUNT; i++) {
      const id = newSessionId(ids);
      assert.match(id, /^[0-9a-f]{8}$/);
      ids.push(id);
    }
    assert.equal(new Set(ids.map(avatarKey)).size, AVATAR_COUNT);
    // Every avatar taken: still a fresh id, with an avatar used once rather than twice.
    const more = newSessionId(ids);
    assert.ok(!ids.includes(more));
    const uses = ids.filter((id) => avatarKey(id) === avatarKey(more)).length;
    assert.equal(uses, 1);
  });

  it("never returns an existing id, and stops drawing at the cap when no avatar is free", () => {
    let draws = 0;
    assert.equal(
      newSessionId(["aaaaaaaa"], () => (draws++ < 1000 ? "aaaaaaaa" : "bbbbbbbb")),
      "bbbbbbbb",
    );

    // Ids sharing the avatar of an existing one: none is free, so it settles for one of them.
    const taken = "00000000";
    const lookalikes: string[] = [];
    for (let n = 1; lookalikes.length < 300; n++) {
      const id = n.toString(16).padStart(8, "0");
      if (avatarKey(id) === avatarKey(taken)) lookalikes.push(id);
    }
    draws = 0;
    const id = newSessionId([taken], () => lookalikes[draws++]);
    assert.equal(draws, 256);
    assert.equal(id, lookalikes[0]);
  });

  it("derives the same avatar from the same id", () => {
    assert.deepEqual(sessionAvatar("8a1bbb12"), sessionAvatar("8a1bbb12"));
  });
});
