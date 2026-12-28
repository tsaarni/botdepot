/** Per-(sessionId, id) external React store for session artifacts, so an update only re-renders the components that show it. */
import { useSyncExternalStore } from "react";
import type { ArtifactEntry } from "../../../protocol/ws-ui.ts";
import { useFileViewer } from "../files/file-viewer-context.tsx";

function artifactKey(sessionId: string, id: string): string {
  return `${sessionId}\0${id}`;
}

class ArtifactStore {
  private entries = new Map<string, ArtifactEntry>();
  private listeners = new Map<string, Set<() => void>>();

  hydrate(
    sessionId: string,
    artifacts: ArtifactEntry[],
    linkedArtifacts?: Record<string, ArtifactEntry[]>,
  ): void {
    const affected = new Set<string>(this.entries.keys());
    this.entries.clear();
    for (const art of artifacts) {
      const k = artifactKey(sessionId, art.id);
      this.entries.set(k, art);
      affected.add(k);
    }
    if (linkedArtifacts) {
      for (const [linkedId, list] of Object.entries(linkedArtifacts)) {
        for (const art of list) {
          const k = artifactKey(linkedId, art.id);
          this.entries.set(k, art);
          affected.add(k);
        }
      }
    }
    for (const k of affected) {
      this.notify(k);
    }
  }

  upsert(sessionId: string, artifact: ArtifactEntry): void {
    const k = artifactKey(sessionId, artifact.id);
    this.entries.set(k, artifact);
    this.notify(k);
  }

  clear(): void {
    const affected = new Set<string>(this.entries.keys());
    this.entries.clear();
    for (const k of affected) {
      this.notify(k);
    }
  }

  get(sessionId: string | undefined, id: string): ArtifactEntry | undefined {
    if (!sessionId) return undefined;
    return this.entries.get(artifactKey(sessionId, id));
  }

  subscribe(sessionId: string | undefined, id: string, listener: () => void): () => void {
    if (!sessionId) return () => {};
    const k = artifactKey(sessionId, id);
    let set = this.listeners.get(k);
    if (!set) {
      set = new Set();
      this.listeners.set(k, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(k);
    };
  }

  private notify(k: string): void {
    const set = this.listeners.get(k);
    if (!set) return;
    for (const listener of set) {
      listener();
    }
  }
}

export const artifactStore = new ArtifactStore();

/** The revision of an artifact in session `sessionId`; undefined without an `id` or before it is submitted. */
export function useArtifactRevision(sessionId: string, id: string | undefined): number | undefined {
  return useSyncExternalStore(
    (onStoreChange) => artifactStore.subscribe(sessionId, id ?? "", onStoreChange),
    () => artifactStore.get(sessionId, id ?? "")?.rev,
  );
}

export function useArtifact(id: string): ArtifactEntry | undefined {
  const sessionId = useFileViewer()?.sessionId;
  return useSyncExternalStore(
    (onStoreChange) => artifactStore.subscribe(sessionId, id, onStoreChange),
    () => artifactStore.get(sessionId, id),
    () => artifactStore.get(sessionId, id),
  );
}
