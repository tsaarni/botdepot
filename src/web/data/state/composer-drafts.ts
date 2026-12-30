/**
 * Per-session composer drafts (text, attachments, prompt references, and the sent prompt being
 * edited), kept in this browser across session switches, reloads, and restarts.
 */
import { useSyncExternalStore } from "react";
import type { PromptAttachment, PromptReference } from "../../../protocol/ws-ui.ts";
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
  /** Set while the draft is an edit of a sent prompt, which sending replaces. */
  editing?: DraftEditing;
}

export interface DraftEditing {
  /** The timeline id of the sent prompt. */
  itemId: string;
  /** The draft the edit replaced, which Cancel brings back. */
  saved: Omit<ComposerDraft, "editing">;
}

export interface ComposerDraftStore {
  /** The session's draft; the same object until it changes, so it can feed `useSyncExternalStore`. */
  load: (sessionId: string) => ComposerDraft;
  saveText: (sessionId: string, text: string) => void;
  saveAttachments: (sessionId: string, attachments: PromptAttachment[]) => void;
  appendAttachment: (sessionId: string, attachment: PromptAttachment) => PromptAttachment[];
  saveReferences: (sessionId: string, references: PromptReference[]) => void;
  /**
   * Replace the draft with the sent prompt `itemId` to edit it, keeping the current draft for
   * `cancelEdit`. Editing another prompt keeps the draft saved by the first edit.
   */
  startEdit: (sessionId: string, itemId: string, prompt: Omit<ComposerDraft, "editing">) => void;
  /** Leave the edit and bring back the draft it replaced. */
  cancelEdit: (sessionId: string) => void;
  /** Empty the draft and leave any edit. */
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
  if (!isObject(value)) return false;
  if (value.kind === "page-context") {
    return typeof value.artifactId === "string" && typeof value.text === "string";
  }
  if (value.kind === "quote") {
    return typeof value.text === "string" && typeof value.source === "string";
  }
  if (value.kind === "lines") {
    return (
      typeof value.path === "string" &&
      typeof value.startLine === "number" &&
      typeof value.endLine === "number" &&
      typeof value.text === "string" &&
      (value.rev === undefined || typeof value.rev === "string") &&
      (value.artifactId === undefined || typeof value.artifactId === "string")
    );
  }
  return (
    value.kind === "diagram" &&
    typeof value.diagramId === "string" &&
    (value.elementId === undefined || typeof value.elementId === "string") &&
    typeof value.label === "string"
  );
}

function isEmptyDraft(draft: ComposerDraft): boolean {
  return (
    draft.text === "" &&
    draft.attachments.length === 0 &&
    draft.references.length === 0 &&
    !draft.editing
  );
}

function parseContent(entry: Record<string, unknown>): Omit<ComposerDraft, "editing"> {
  return {
    text: typeof entry.text === "string" ? entry.text : "",
    attachments: Array.isArray(entry.attachments)
      ? entry.attachments.filter(isPromptAttachment)
      : [],
    references: Array.isArray(entry.references) ? entry.references.filter(isPromptReference) : [],
  };
}

function parseDraft(entry: unknown): ComposerDraft | undefined {
  if (!isObject(entry)) return undefined;
  const draft: ComposerDraft = parseContent(entry);
  const editing = entry.editing;
  if (isObject(editing) && typeof editing.itemId === "string" && isObject(editing.saved)) {
    draft.editing = { itemId: editing.itemId, saved: parseContent(editing.saved) };
  }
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
    const next: ComposerDraft = { ...(current ?? EMPTY_DRAFT), ...patch };
    if (!next.editing) delete next.editing;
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
    startEdit(sessionId, itemId, prompt) {
      const { editing, ...current } = load(sessionId);
      update(sessionId, { ...prompt, editing: { itemId, saved: editing?.saved ?? current } });
    },
    cancelEdit(sessionId) {
      const { editing } = load(sessionId);
      if (editing) update(sessionId, { ...editing.saved, editing: undefined });
    },
    clear: (sessionId) => update(sessionId, { ...EMPTY_DRAFT, editing: undefined }),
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

/** Subscribe a component to the id of the sent prompt a session's draft edits, if any. */
export function useDraftEditing(sessionId: string | undefined): string | undefined {
  return useSyncExternalStore(composerDrafts.subscribe, () =>
    sessionId ? composerDrafts.load(sessionId).editing?.itemId : undefined,
  );
}

/** Subscribe a component to a session's draft prompt references. */
export function useDraftReferences(sessionId: string | undefined): PromptReference[] {
  return useSyncExternalStore(composerDrafts.subscribe, () =>
    sessionId ? composerDrafts.load(sessionId).references : EMPTY_DRAFT.references,
  );
}
