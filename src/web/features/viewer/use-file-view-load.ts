/** Loading the file the file drawer shows, and loading it again after the agent changes it. */
import { useCallback, useEffect, useState } from "react";
import type { FileViewResponse } from "../../../protocol/rest-api.ts";
import { type FileTarget, fileKey } from "../../../shared/file-links.ts";
import { fileChanges } from "../../data/files/file-changes.ts";
import { fetchArtifactView, fetchSessionFile } from "../../data/files/file-fetch.ts";
import { useArtifactRevision } from "../../data/state/artifact-store.ts";

/**
 * The view of `target` in `sessionId`: a host file on disk, at a revision, or as a diff, or a file
 * artifact's stored copy. While a newly opened file loads, `view` stays the old one and
 * `viewIsCurrent` is false. A file on disk loads again each time the agent may have changed it;
 * an artifact loads again when the agent submits a new version; a revision or a diff between two
 * commits never changes. `reload` loads it again now.
 */
export function useFileViewLoad(sessionId: string, target: FileTarget) {
  const [view, setView] = useState<FileViewResponse | null>(null);
  // The file `view` shows. A revision or diff is part of the file: the same path at another
  // commit is another file.
  const [viewFile, setViewFile] = useState<string | null>(null);
  // Two sessions can each have an artifact or a file of the same name.
  const file = `${sessionId}\0${fileKey(target)}`;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const artifactRev = useArtifactRevision(sessionId, target.artifactId);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new `artifactRev` loads it again
  useEffect(() => {
    if (reloadTick < 0) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    const load = target.artifactId
      ? fetchArtifactView(sessionId, target.artifactId, ctrl.signal)
      : fetchSessionFile(
          sessionId,
          target.path,
          target.diff ? { diff: target.diff } : target.rev ? { rev: target.rev } : undefined,
          ctrl.signal,
        );
    load
      .then((res) => {
        if (!ctrl.signal.aborted) {
          setView(res);
          setViewFile(file);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) {
          setError(err instanceof Error ? err.message : String(err));
          setView(null);
          setLoading(false);
        }
      });
    return () => ctrl.abort();
  }, [
    sessionId,
    file,
    target.path,
    target.artifactId,
    target.rev,
    target.diff,
    artifactRev,
    reloadTick,
  ]);

  const viewPath = view?.path;
  const fixed = Boolean(target.rev || target.diff?.includes(".."));
  useEffect(() => {
    if (!viewPath || target.artifactId || fixed) return;
    let seen = fileChanges.version(sessionId, viewPath);
    return fileChanges.subscribe(() => {
      const now = fileChanges.version(sessionId, viewPath);
      if (now === seen) return;
      seen = now;
      setReloadTick((n) => n + 1);
    });
  }, [sessionId, viewPath, target.artifactId, fixed]);

  const reload = useCallback(() => setReloadTick((n) => n + 1), []);

  return { view, viewIsCurrent: viewFile === file, loading, error, reload };
}
