/** Unit tests for the completion menu's keys and active row. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  completionAction,
  type MenuKey,
  stepActive,
} from "../../../../src/web/completion/completion.ts";

function key(name: string, mods: Partial<MenuKey> = {}): MenuKey {
  return {
    key: name,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    shiftKey: false,
    isComposing: false,
    ...mods,
  };
}

describe("completionAction", () => {
  it("maps arrows, Ctrl-N/P, Tab, Enter, and Escape", () => {
    assert.equal(completionAction(key("ArrowDown")), "next");
    assert.equal(completionAction(key("n", { ctrlKey: true })), "next");
    assert.equal(completionAction(key("p", { ctrlKey: true })), "previous");
    assert.equal(completionAction(key("Tab")), "complete");
    assert.equal(completionAction(key("Enter")), "accept");
    assert.equal(completionAction(key("Escape")), "dismiss");
  });

  it("leaves Shift chords, IME composition, and other keys to the field", () => {
    assert.equal(completionAction(key("Tab", { shiftKey: true })), undefined);
    assert.equal(completionAction(key("Enter", { shiftKey: true })), undefined);
    assert.equal(completionAction(key("Enter", { isComposing: true })), undefined);
    assert.equal(completionAction(key("a")), undefined);
  });
});

describe("stepActive", () => {
  it("wraps and starts from no row at either end", () => {
    assert.equal(stepActive(-1, 3, 1), 0);
    assert.equal(stepActive(-1, 3, -1), 2);
    assert.equal(stepActive(2, 3, 1), 0);
    assert.equal(stepActive(0, 3, -1), 2);
    assert.equal(stepActive(0, 0, 1), -1);
  });
});
