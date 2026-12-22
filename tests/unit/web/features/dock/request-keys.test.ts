/** Unit tests for the request card's key handling. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type RequestKeyEvent,
  requestKeyAction,
} from "../../../../../src/web/features/dock/request-keys.ts";

function key(k: string, mods: Partial<RequestKeyEvent> = {}): RequestKeyEvent {
  return {
    key: k,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    defaultPrevented: false,
    ...mods,
  };
}

describe("requestKeyAction", () => {
  it("leaves every key to the composer when it has focus", () => {
    for (const k of ["Enter", "Escape", "1", "ArrowDown"]) {
      assert.equal(requestKeyAction(key(k), "outside", "choice", true), null);
    }
    assert.equal(requestKeyAction(key("Enter", { metaKey: true }), "outside", "form", true), null);
  });

  it("does nothing while a menu or dialog is open", () => {
    assert.equal(requestKeyAction(key("Escape"), "overlay", "permission", true), null);
    assert.equal(requestKeyAction(key("Enter"), "overlay", "permission", true), null);
  });

  it("accepts with Enter from the page and leaves a focused button its own activation", () => {
    assert.deepEqual(requestKeyAction(key("Enter"), "page", "permission", true), {
      type: "accept",
    });
    assert.equal(requestKeyAction(key("Enter"), "control", "permission", true), null);
    assert.equal(requestKeyAction(key("Enter"), "page", "form", true), null);
  });

  it("dismisses with Escape from the page or a control, but not from a field", () => {
    assert.deepEqual(requestKeyAction(key("Escape"), "page", "form", true), { type: "dismiss" });
    assert.deepEqual(requestKeyAction(key("Escape"), "control", "permission", true), {
      type: "dismiss",
    });
    assert.equal(requestKeyAction(key("Escape"), "field", "form", true), null);
  });

  it("picks, moves, and accepts on a focused choice row", () => {
    assert.deepEqual(requestKeyAction(key("3"), "choice", "choice", true), {
      type: "pick",
      index: 2,
    });
    assert.deepEqual(requestKeyAction(key("ArrowUp"), "choice", "choice", true), {
      type: "move",
      delta: -1,
    });
    assert.deepEqual(requestKeyAction(key("Enter"), "choice", "choice", true), { type: "accept" });
    assert.equal(requestKeyAction(key("0"), "page", "choice", true), null);
    assert.equal(requestKeyAction(key("1"), "page", "permission", true), null);
  });

  it("submits a form with the platform modifier from inside its fields", () => {
    assert.deepEqual(requestKeyAction(key("Enter", { metaKey: true }), "field", "form", true), {
      type: "submit",
    });
    assert.deepEqual(requestKeyAction(key("Enter", { ctrlKey: true }), "field", "form", false), {
      type: "submit",
    });
    assert.equal(requestKeyAction(key("Enter", { ctrlKey: true }), "field", "form", true), null);
  });

  it("ignores keys with other modifiers, while composing, or already handled", () => {
    assert.equal(requestKeyAction(key("1", { altKey: true }), "page", "choice", true), null);
    assert.equal(
      requestKeyAction(key("Enter", { isComposing: true }), "page", "choice", true),
      null,
    );
    assert.equal(
      requestKeyAction(key("Escape", { defaultPrevented: true }), "page", "permission", true),
      null,
    );
  });

  it("launches an ended session's agent with Enter from the page only", () => {
    assert.deepEqual(requestKeyAction(key("Enter"), "page", "launch", true), { type: "accept" });
    assert.equal(requestKeyAction(key("Enter"), "control", "launch", true), null);
    assert.equal(requestKeyAction(key("Enter"), "outside", "launch", true), null);
    assert.equal(requestKeyAction(key("Escape"), "page", "launch", true), null);
    assert.equal(requestKeyAction(key("1"), "page", "launch", true), null);
  });
});
