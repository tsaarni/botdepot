/** Unit tests for the minimal ZIP archive writer (`src/server/zip.ts`). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inflateRawSync } from "node:zlib";
import { createZip } from "../../../src/server/zip.ts";

/** Read entries back from a ZIP buffer by parsing its local file headers. */
function readZipEntries(buf: Buffer): Array<{ path: string; data: Buffer }> {
  const entries: Array<{ path: string; data: Buffer }> = [];
  let offset = 0;
  while (offset + 4 <= buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const method = buf.readUInt16LE(offset + 8);
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const path = buf.subarray(nameStart, nameStart + nameLen).toString("utf8");
    const dataStart = nameStart + nameLen + extraLen;
    const compressed = buf.subarray(dataStart, dataStart + compSize);
    const data = method === 8 ? inflateRawSync(compressed) : Buffer.from(compressed);
    entries.push({ path, data });
    offset = dataStart + compSize;
  }
  return entries;
}

describe("createZip", () => {
  it("round-trips text, UTF-8 paths, and binary entries with valid EOCD", () => {
    const repeated = "hello world ".repeat(200);
    const tiny = Buffer.from([1, 2, 3, 4]);
    const zip = createZip([
      { path: "session.md", data: repeated },
      { path: "assets/diagräm.bin", data: tiny },
    ]);

    const entries = readZipEntries(zip);
    assert.equal(entries.length, 2);
    assert.equal(entries[0]?.path, "session.md");
    assert.equal(entries[0]?.data.toString("utf8"), repeated);
    assert.equal(entries[1]?.path, "assets/diagräm.bin");
    assert.deepEqual(entries[1]?.data, tiny);

    // End of central directory signature at the end.
    assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
    assert.equal(zip.readUInt16LE(zip.length - 12), 2);
  });
});
