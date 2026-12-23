/**
 * Reading the data a chart names: `artifact:<id>`, a file artifact of the session, or a path
 * relative to the `.mdx` file the chart is in, read through the session's host.
 */
import path from "node:path";
import type { ReadData } from "../../diagram-next/data.ts";
import type { SessionFileProvider } from "../base/host-rpc.ts";
import { readArtifactData } from "../base/session-files.ts";

/** The most bytes of one data file, as for a file artifact. */
const MAX_DATA_BYTES = 10 * 1024 * 1024;

/** Where a chart reads from: the session's artifacts, and files beside an `.mdx` file in `dir`. */
export interface DataPlace {
  sessionId?: string;
  /** Reads `artifact:<id>` bytes; the store by default. */
  readArtifact?: (sessionId: string, id: string) => Buffer | null;
  files?: { provider: SessionFileProvider; dir: string };
}

/** A reader for `Lookups.data` through `loadData`; it rejects when the host cannot read a file. */
export function dataReader(place: DataPlace): ReadData {
  return async (ref) => {
    const id = /^artifact:(.+)$/.exec(ref)?.[1];
    if (id !== undefined) {
      const bytes = place.sessionId
        ? (place.readArtifact ?? readArtifactData)(place.sessionId, id)
        : null;
      return bytes
        ? { text: bytes.toString("utf8") }
        : { error: `is no file artifact of this session. Submit the file, then name its id.` };
    }
    if (!place.files)
      return {
        error: `is a path, but a diagram in a reply reads only artifacts. Submit the file as an artifact, then write "artifact:<id>".`,
      };
    const { provider, dir } = place.files;
    const read = await provider.read(path.resolve(dir, ref), MAX_DATA_BYTES);
    return { text: Buffer.from(read.data).toString("utf8") };
  };
}
