/** Unit tests for prompt reference identity. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PromptReference } from "../../../../src/protocol/ws-ui.ts";
import { mergeReferences } from "../../../../src/web/data/prompt-references.ts";

describe("mergeReferences", () => {
  it("drops references whose content the list already holds", () => {
    const quote: PromptReference = { kind: "quote", text: "the", itemId: "r1", source: "reply" };
    const otherItem: PromptReference = { ...quote, itemId: "r2" };
    const pick: PromptReference = {
      kind: "diagram",
      diagramId: "flow",
      elementId: "auth",
      label: "Auth",
    };
    assert.deepEqual(mergeReferences([quote, pick], [{ ...quote }, otherItem, { ...pick }]), [
      quote,
      pick,
      otherItem,
    ]);
  });
});
