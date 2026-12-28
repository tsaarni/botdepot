/** `artifact:<id>` references in replies, and the URL of a file artifact's stored copy. */
import type { ArtifactEntry } from "../../../protocol/ws-ui.ts";

const PREFIX = "artifact:";

/** The artifact id an `artifact:<id>` image source or link names, else undefined. */
export function parseArtifactHref(href: string | undefined): string | undefined {
  const trimmed = href?.trim();
  if (!trimmed?.startsWith(PREFIX)) return undefined;
  return trimmed.slice(PREFIX.length) || undefined;
}

/** Where the browser loads a file artifact's stored copy; the revision keeps caches fresh. */
export function artifactDataUrl(
  sessionId: string,
  entry: Pick<ArtifactEntry, "id" | "rev">,
): string {
  return `/api/sessions/${encodeURIComponent(sessionId)}/artifacts/${encodeURIComponent(entry.id)}/data?rev=${entry.rev}`;
}
