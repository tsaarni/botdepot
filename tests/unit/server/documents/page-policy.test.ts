/** The policy inside an exported page. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { withPagePolicy } from "../../../../src/server/documents/page-policy.ts";

const place = (page: string) =>
  withPagePolicy(Buffer.from(page))
    .toString()
    .replace(/<meta http-equiv[^>]*>/, "{policy}");

describe("withPagePolicy", () => {
  it("comes after the doctype and before every tag that could load something", () => {
    assert.equal(
      place("<!doctype html>\n<script>1</script>"),
      "<!doctype html>{policy}\n<script>1</script>",
    );
    assert.equal(
      place("\ufeff<!-- a > b -->\n<!DOCTYPE html><html lang=fi>"),
      "\ufeff<!-- a > b -->\n<!DOCTYPE html>{policy}<html lang=fi>",
    );
    assert.equal(place("<img src=x><!doctype html>ö"), "{policy}<img src=x><!doctype html>ö");
    assert.equal(place("<!-- open <script>1</script>"), "{policy}<!-- open <script>1</script>");
  });
});
