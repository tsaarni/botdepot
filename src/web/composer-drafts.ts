/**
 * Per-session composer drafts (text, attachments, and prompt references), kept in this browser
 * across session switches, reloads, and restarts.
 */
import { useSyncExternalStore } from "react";
import type { PromptAttachment, PromptReference } from "../protocol/ws-ui.ts";
import {
  browserPreferences,
  createStoredValue,
  isObject,
  type KeyValueStorage,
  parseRecord,
} from "./stored-value.ts";

const STORAGE_KEY = "botdepot:drafts";

export interface ComposerDraft {
  text: string;
  attachments: PromptAttachment[];
  references: PromptReference[];
}

export interface ComposerDraftStore {
  /** The session's draft; the same object until it changes, so it can feed `useSyncExternalStore`. */
  load: (sessionId: string) => ComposerDraft;
  saveText: (sessionId: string, text: string) => void;
  saveAttachments: (sessionId: string, attachments: PromptAttachment[]) => void;
  appendAttachment: (sessionId: string, attachment: PromptAttachment) => PromptAttachment[];
  saveReferences: (sessionId: string, references: PromptReference[]) => void;
  clear: (sessionId: string) => void;
  deleteMany: (sessionIds: readonly string[]) => void;
  subscribe: (listener: () => void) => () => void;
}

const EMPTY_DRAFT: ComposerDraft = { text: "", attachments: [], references: [] };

function isPromptAttachment(value: unknown): value is PromptAttachment {
  return (
    isObject(value) &&
    typeof value.id === "string" &&
    typeof value.mimeType === "string" &&
    typeof value.name === "string" &&
    typeof value.size === "number" &&
    Number.isFinite(value.size)
  );
}

function isPromptReference(value: unknown): value is PromptReference {
  if (!isObject(value) || typeof value.id !== "string") return false;
  if (value.kind === "quote") {
    return typeof value.text === "string" && typeof value.source === "string";
  }
  return (
    value.kind === "diagram" &&
    typeof value.diagramId === "string" &&
    typeof value.elementId === "string" &&
    typeof value.label === "string"
  );
}

function isEmptyDraft(draft: ComposerDraft): boolean {
  return draft.text === "" && draft.attachments.length === 0 && draft.references.length === 0;
}

function parseDraft(entry: unknown): ComposerDraft | undefined {
  if (!isObject(entry)) return undefined;
  const draft: ComposerDraft = {
    text: typeof entry.text === "string" ? entry.text : "",
    attachments: Array.isArray(entry.attachments)
      ? entry.attachments.filter(isPromptAttachment)
      : [],
    references: Array.isArray(entry.references) ? entry.references.filter(isPromptReference) : [],
  };
  return isEmptyDraft(draft) ? undefined : draft;
}

/** Create a per-session draft store over `storage`. */
export function createComposerDraftStore(storage?: KeyValueStorage): ComposerDraftStore {
  const drafts = createStoredValue(
    storage,
    STORAGE_KEY,
    (raw) => parseRecord(raw, parseDraft),
    (map) => Object.keys(map).length === 0,
  );

  function load(sessionId: string): ComposerDraft {
    return drafts.get()[sessionId] ?? EMPTY_DRAFT;
  }

  function update(sessionId: string, patch: Partial<ComposerDraft>) {
    const map = drafts.get();
    const current = map[sessionId];
    const next = { ...(current ?? EMPTY_DRAFT), ...patch };
    if (isEmptyDraft(next)) {
      if (!current) return;
      const { [sessionId]: _, ...rest } = map;
      drafts.set(rest);
    } else {
      drafts.set({ ...map, [sessionId]: next });
    }
  }

  return {
    load,
    saveText: (sessionId, text) => update(sessionId, { text }),
    saveAttachments: (sessionId, attachments) =>
      update(sessionId, { attachments: [...attachments] }),
    appendAttachment(sessionId, attachment) {
      const attachments = [...load(sessionId).attachments, attachment];
      update(sessionId, { attachments });
      return attachments;
    },
    saveReferences: (sessionId, references) => update(sessionId, { references }),
    clear: (sessionId) => update(sessionId, EMPTY_DRAFT),
    deleteMany(sessionIds) {
      const map = drafts.get();
      if (!sessionIds.some((id) => id in map)) return;
      const next = { ...map };
      for (const id of sessionIds) delete next[id];
      drafts.set(next);
    },
    subscribe: drafts.subscribe,
  };
}

/** Browser-wide per-session composer draft store. */
export const composerDrafts = createComposerDraftStore(browserPreferences);

/** Subscribe a component to a session's draft prompt references. */
export function useDraftReferences(sessionId: string | undefined): PromptReference[] {
  return useSyncExternalStore(composerDrafts.subscribe, () =>
    sessionId ? composerDrafts.load(sessionId).references : EMPTY_DRAFT.references,
  );
}
