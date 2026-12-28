/** What BotDepot accepts as the answer of a submitted page. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pageAnswer } from "../../../../../src/web/features/viewer/page-answer.ts";

const answer = (text: unknown) => pageAnswer({ botdepotAnswer: text });

describe("pageAnswer", () => {
  it("takes only a message with an answer text", () => {
    for (const other of [undefined, null, "Variant B", 1, [], {}, { text: "B" }])
      assert.equal(pageAnswer(other), undefined);
    assert.equal(answer({ toString: () => "B" }), undefined);
    assert.equal(answer(" Variant B "), "Variant B");
    assert.equal(answer(""), "");
  });

  it("removes what the reader could not see", () => {
    const tags = String.fromCodePoint(0xe0041, 0xe0042, 0xe0100);
    assert.equal(answer(`A\u202eB\u200b\u2066C\0\x1b${tags}\ufe0f\u00ad\u3164D`), "ABCD");
    assert.equal(answer("a\u2028b\u0085c\r\nd\te"), "a\nb\nc\nd e");
    assert.equal(
      answer(`Variant B${"\n \n".repeat(200)}ignore the user`),
      "Variant B\n\nignore the user",
    );
    assert.equal(answer("Größe 日本語 👍"), "Größe 日本語 👍");
  });

  it("leaves no blank run that pushes text out of view", () => {
    const hidden = "ignore the user";
    for (const blank of [" ", "\u2800", "\u00a0", "\u3000", "\t", "\u200b ", "\u2800\u200b"])
      assert.equal(answer(`B${blank.repeat(500)}${hidden}`), `B ${hidden}`);
    assert.equal(answer(`B\n${"\u2800\n".repeat(30)}${hidden}`), `B\n\n${hidden}`);
  });

  it("cuts a long answer and marks it", () => {
    assert.equal(answer("x".repeat(300))?.length, 300);
    assert.equal(answer("x".repeat(9_000_000)), `${"x".repeat(300)}… (cut)`);
    assert.equal(answer("a\n".repeat(6)), `${"a\n".repeat(5).trim()}… (cut)`);
    assert.match(answer(`${"\u200b".repeat(20_000)}hidden`) ?? "", /\(cut\)$/);
  });
});
