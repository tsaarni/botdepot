/** Unit tests for heading slug generation and `#anchor` target parsing. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  elementAnchor,
  headingAnchors,
  headingSlug,
  parseAnchorTarget,
} from "../../../src/document/anchors.ts";

describe("headingSlug", () => {
  it("normalizes headings to lowercase dash-separated slugs", () => {
    assert.equal(headingSlug("Auth & Token Flow"), "auth-token-flow");
    assert.equal(headingSlug("  Step 1: Check Cache!  "), "step-1-check-cache");
    assert.equal(headingSlug("`session.ts` internals"), "sessionts-internals");
  });
});

describe("headingAnchors", () => {
  it("numbers headings with the same text as GitHub does", () => {
    const anchors = (...texts: string[]) => texts.map(headingAnchors());
    assert.deepEqual(anchors("Setup", "Setup", "Use", "Setup"), [
      "setup",
      "setup-1",
      "use",
      "setup-2",
    ]);
    assert.deepEqual(anchors("Setup", "Setup", "Setup 1"), ["setup", "setup-1", "setup-1-1"]);
    assert.deepEqual(anchors("Setup 1", "Setup", "Setup"), ["setup-1", "setup", "setup-2"]);
    assert.deepEqual(anchors("!", "!"), ["", ""]);
  });
});

describe("elementAnchor", () => {
  it("names an element that parseAnchorTarget finds again, or the whole diagram", () => {
    assert.deepEqual(parseAnchorTarget(elementAnchor("flow", "auth--api"))?.diagramElement, {
      figure: "flow",
      element: "auth--api",
    });
    assert.equal(elementAnchor("flow"), "flow");
  });
});

describe("parseAnchorTarget", () => {
  it("parses heading and diagram anchors", () => {
    assert.deepEqual(parseAnchorTarget("#Auth-Flow"), {
      target: "auth-flow",
      collapsed: "auth-flow",
    });
    assert.deepEqual(parseAnchorTarget("#request-flow--auth-service"), {
      target: "request-flow--auth-service",
      collapsed: "request-flow-auth-service",
      diagramElement: { figure: "request-flow", element: "auth-service" },
    });
    assert.equal(parseAnchorTarget("#"), null);
  });
});
