/** Unit tests for heading slug generation and `#anchor` target parsing. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { headingSlug, parseAnchorTarget } from "../../../../../src/web/ui/prose/anchors.ts";

describe("headingSlug", () => {
  it("normalizes headings to lowercase dash-separated slugs", () => {
    assert.equal(headingSlug("Auth & Token Flow"), "auth-token-flow");
    assert.equal(headingSlug("  Step 1: Check Cache!  "), "step-1-check-cache");
    assert.equal(headingSlug("`session.ts` internals"), "sessionts-internals");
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
