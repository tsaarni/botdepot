import assert from "node:assert/strict";
import { test } from "node:test";
import { figureTitle } from "../../../../src/shared/figure-title.ts";

/** Unit tests for the title a figure header shows for its id. */

test("reads dashes and underscores as spaces and capitalizes the first letter", () => {
  assert.equal(figureTitle("checkout-flow"), "Checkout flow");
  assert.equal(figureTitle("token_refresh--sequence"), "Token refresh sequence");
});

test("keeps the case of other letters", () => {
  assert.equal(figureTitle("API-gateway"), "API gateway");
  assert.equal(figureTitle("orders-v2"), "Orders v2");
});
