/** `newSessionId` and `sessionAvatar`: new sessions get avatars that look different from live ones. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { newSessionId } from "../../../src/server/session-id.ts";
import {
  AVATAR_GLYPHS,
  AVATAR_MAX_DISTANCE,
  avatarDistance,
  sessionAvatar,
} from "../../../src/shared/session-avatar.ts";

/** Hex ids in order, so tests can find ids with given avatars. */
const hexIds = (from = 1) =>
  (function* () {
    for (let n = from; ; n++) yield n.toString(16).padStart(8, "0");
  })();

/** The first id whose avatar's distance from `id`'s satisfies `test`. */
function idAt(id: string, test: (distance: number) => boolean): string {
  for (const candidate of hexIds()) {
    if (candidate !== id && test(avatarDistance(sessionAvatar(id), sessionAvatar(candidate))))
      return candidate;
  }
  throw new Error("unreachable");
}

describe("newSessionId", () => {
  it("takes the drawn id farthest from the live sessions' avatars", () => {
    const live = "00000000";
    const twin = idAt(live, (d) => d === 0);
    const far = idAt(live, (d) => d > AVATAR_MAX_DISTANCE * 0.8);
    const draws = [twin, far, twin];
    let i = 0;
    assert.equal(
      newSessionId([{ id: live, ended: false }], () => draws[i++ % draws.length]),
      far,
    );
  });

  it("weighs ended sessions only to break ties", () => {
    const ended = "00000000";
    const twin = idAt(ended, (d) => d === 0);
    const other = idAt(ended, (d) => d > 0);
    let i = 0;
    const draws = [twin, other];
    assert.equal(
      newSessionId([{ id: ended, ended: true }], () => draws[i++ % 2]),
      other,
    );
  });

  it("never returns an existing id", () => {
    let draws = 0;
    const id = newSessionId([{ id: "aaaaaaaa", ended: false }], () =>
      draws++ < 1000 ? "aaaaaaaa" : "bbbbbbbb",
    );
    assert.equal(id, "bbbbbbbb");
    assert.match(newSessionId([]), /^[0-9a-f]{8}$/);
  });
});

describe("sessionAvatar", () => {
  it("derives the same avatar from the same id, within the glyph table", () => {
    assert.deepEqual(sessionAvatar("8a1bbb12"), sessionAvatar("8a1bbb12"));
    assert.ok(sessionAvatar("8a1bbb12").glyph < AVATAR_GLYPHS.length);
  });

  it("builds every glyph from closed paths with distinct form and treatment", () => {
    const keys = AVATAR_GLYPHS.map((g) => `${g.name}/${g.treatment}`);
    assert.equal(new Set(keys).size, keys.length);
    for (const g of AVATAR_GLYPHS) {
      assert.ok(g.paths.length > 0);
      for (const p of g.paths) assert.match(p.d, /^M[-\d. L]+Z(M[-\d. L]+Z)*$/);
    }
  });
});
