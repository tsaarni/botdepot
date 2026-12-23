/** Unit tests for the minimal ZIP archive writer (`src/server/sessions/zip.ts`). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createZip } from "../../../../src/server/sessions/zip.ts";
import { readZip } from "../zip-reader.ts";

describe("createZip", () => {
  it("round-trips text, UTF-8 paths, and binary entries with valid EOCD", () => {
    const repeated = "hello world ".repeat(200);
    const tiny = Buffer.from([1, 2, 3, 4]);
    const zip = createZip([
      { path: "session.md", data: repeated },
      { path: "assets/diagräm.bin", data: tiny },
    ]);

    const entries = readZip(zip);
    assert.deepEqual([...entries.keys()], ["session.md", "assets/diagräm.bin"]);
    assert.equal(entries.get("session.md")?.toString("utf8"), repeated);
    assert.deepEqual(entries.get("assets/diagräm.bin"), tiny);

    // End of central directory signature at the end.
    assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
    assert.equal(zip.readUInt16LE(zip.length - 12), 2);
  });
});
