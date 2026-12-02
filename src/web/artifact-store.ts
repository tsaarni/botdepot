/** Per-id external React store for session artifacts, so an update only re-renders the components that show it. */
import { useSyncExternalStore } from "react";
import type { ArtifactEntry } from "../protocol/ws-ui.ts";

class ArtifactStore {
  private entries = new Map<string, ArtifactEntry>();
  private listeners = new Map<string, Set<() => void>>();

  hydrate(artifacts: ArtifactEntry[]): void {
    const affected = new Set<string>(this.entries.keys());
    this.entries.clear();
    for (const art of artifacts) {
      this.entries.set(art.id, art);
      affected.add(art.id);
    }
    for (const k of affected) {
      this.notify(k);
    }
  }

  upsert(artifact: ArtifactEntry): void {
    this.entries.set(artifact.id, artifact);
    this.notify(artifact.id);
  }

  clear(): void {
    this.hydrate([]);
  }

  get(id: string): ArtifactEntry | undefined {
    return this.entries.get(id);
  }

  subscribe(id: string, listener: () => void): () => void {
    let set = this.listeners.get(id);
    if (!set) {
      set = new Set();
      this.listeners.set(id, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(id);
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

export function useArtifact(id: string): ArtifactEntry | undefined {
  return useSyncExternalStore(
    (onStoreChange) => artifactStore.subscribe(id, onStoreChange),
    () => artifactStore.get(id),
  );
}
