/** Per-session composer drafts (text and attachments), kept across session switches and reloads. */
import type { PromptAttachment } from "../protocol/ws-ui.ts";

const STORAGE_KEY = "botdepot:drafts";

export interface ComposerDraft {
  text: string;
  attachments: PromptAttachment[];
}

export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface ComposerDraftStore {
  load: (sessionId: string) => ComposerDraft;
  saveText: (sessionId: string, text: string) => void;
  saveAttachments: (sessionId: string, attachments: PromptAttachment[]) => void;
  appendAttachment: (sessionId: string, attachment: PromptAttachment) => PromptAttachment[];
  clear: (sessionId: string) => void;
  deleteMany: (sessionIds: readonly string[]) => void;
}

const EMPTY_DRAFT: ComposerDraft = { text: "", attachments: [] };

function isPromptAttachment(value: unknown): value is PromptAttachment {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    typeof record.mimeType === "string" &&
    typeof record.name === "string" &&
    typeof record.size === "number" &&
    Number.isFinite(record.size)
  );
}

function readStorage(storage: DraftStorage | undefined): Map<string, ComposerDraft> {
  const map = new Map<string, ComposerDraft>();
  if (!storage) return map;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return map;
    for (const [id, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const record = entry as Record<string, unknown>;
      const text = typeof record.text === "string" ? record.text : "";
      const attachments = Array.isArray(record.attachments)
        ? record.attachments.filter(isPromptAttachment)
        : [];
      if (text.length > 0 || attachments.length > 0) {
        map.set(id, { text, attachments });
      }
    }
  } catch {
    // Ignore malformed or inaccessible storage.
  }
  return map;
}

function writeStorage(storage: DraftStorage | undefined, map: Map<string, ComposerDraft>) {
  if (!storage) return;
  try {
    if (map.size === 0) {
      storage.removeItem(STORAGE_KEY);
      return;
    }
    const serialized: Record<string, ComposerDraft> = {};
    for (const [id, draft] of map) {
      serialized[id] = draft;
    }
    storage.setItem(STORAGE_KEY, JSON.stringify(serialized));
  } catch {
    // Ignore storage quota or private mode errors; the in-memory map still keeps drafts.
  }
}

/** Create a per-session draft store backed by an in-memory map and optional browser storage. */
export function createComposerDraftStore(storage?: DraftStorage): ComposerDraftStore {
  let cache: Map<string, ComposerDraft> | null = null;

  function entries(): Map<string, ComposerDraft> {
    if (!cache) cache = readStorage(storage);
    return cache;
  }

  function setEntry(sessionId: string, text: string, attachments: PromptAttachment[]) {
    const map = entries();
    if (text.length === 0 && attachments.length === 0) {
      if (!map.delete(sessionId)) return;
    } else {
      map.set(sessionId, { text, attachments });
    }
    writeStorage(storage, map);
  }

  return {
    load(sessionId) {
      const found = entries().get(sessionId);
      return found ? { text: found.text, attachments: [...found.attachments] } : EMPTY_DRAFT;
    },

    saveText(sessionId, text) {
      const current = entries().get(sessionId);
      setEntry(sessionId, text, current ? current.attachments : []);
    },

    saveAttachments(sessionId, attachments) {
      const current = entries().get(sessionId);
      setEntry(sessionId, current ? current.text : "", [...attachments]);
    },

    appendAttachment(sessionId, attachment) {
      const current = entries().get(sessionId);
      const next = [...(current ? current.attachments : []), attachment];
      setEntry(sessionId, current ? current.text : "", next);
      return next;
    },

    clear(sessionId) {
      const map = entries();
      if (!map.delete(sessionId)) return;
      writeStorage(storage, map);
    },

    deleteMany(sessionIds) {
      if (sessionIds.length === 0) return;
      const map = entries();
      let changed = false;
      for (const id of sessionIds) {
        if (map.delete(id)) changed = true;
      }
      if (changed) writeStorage(storage, map);
    },
  };
}

function browserStorage(): DraftStorage | undefined {
  try {
    return typeof localStorage !== "undefined" ? localStorage : undefined;
  } catch {
    return undefined;
  }
}

/** Browser-wide per-session composer draft store. */
export const composerDrafts = createComposerDraftStore(browserStorage());
