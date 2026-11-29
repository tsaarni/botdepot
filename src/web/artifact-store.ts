/** Per-key external React store for session artifacts so updates only re-render matching components. */
import { useSyncExternalStore } from "react";
import type { ArtifactEntry } from "../protocol/ws-ui.ts";

class ArtifactStore {
  private entries = new Map<string, ArtifactEntry>();
  private listeners = new Map<string, Set<() => void>>();

  private key(kind: string, id: string): string {
    return `${kind}:${id}`;
  }

  hydrate(artifacts: ArtifactEntry[]): void {
    const affected = new Set<string>(this.entries.keys());
    this.entries.clear();
    for (const art of artifacts) {
      const k = this.key(art.kind, art.id);
      this.entries.set(k, art);
      affected.add(k);
    }
    for (const k of affected) {
      this.notify(k);
    }
  }

  upsert(artifact: ArtifactEntry): void {
    const k = this.key(artifact.kind, artifact.id);
    this.entries.set(k, artifact);
    this.notify(k);
  }

  clear(): void {
    this.hydrate([]);
  }

  get(kind: string, id: string): ArtifactEntry | undefined {
    return this.entries.get(this.key(kind, id));
  }

  subscribe(kind: string, id: string, listener: () => void): () => void {
    const k = this.key(kind, id);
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

export function useArtifact(kind: string, id: string): ArtifactEntry | undefined {
  return useSyncExternalStore(
    (onStoreChange) => artifactStore.subscribe(kind, id, onStoreChange),
    () => artifactStore.get(kind, id),
  );
}
