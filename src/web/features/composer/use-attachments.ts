/** The files attached to a session's draft prompt: uploads, paste, drag and drop, and the file picker. */
import { type ChangeEvent, type ClipboardEvent, type DragEvent, useState } from "react";
import type { PromptAttachment } from "../../../protocol/ws-ui.ts";
import { resolveFileMimeType, uploadAttachment } from "../../data/attachments.ts";
import { composerDrafts } from "../../data/state/composer-drafts.ts";

/**
 * The draft's attachments, kept in the session's saved draft. Files of a type not in
 * `acceptedTypes` are refused with an error; with none accepted, nothing can be attached.
 * `onAccept` runs when an upload starts, as the minimized composer expands to show it.
 */
export function useAttachments(sessionId: string, acceptedTypes: string[], onAccept: () => void) {
  const [attachments, setAttachments] = useState<PromptAttachment[]>(
    () => composerDrafts.load(sessionId).attachments,
  );
  const [uploadingCount, setUploadingCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const canAttach = acceptedTypes.length > 0;

  async function attachFiles(files: File[]) {
    if (!canAttach || files.length === 0) return;
    setError(null);
    const rejected: string[] = [];
    const accepted: { file: File; mimeType: string }[] = [];
    for (const file of files) {
      const mimeType = resolveFileMimeType(file);
      if (mimeType && acceptedTypes.includes(mimeType)) {
        accepted.push({ file, mimeType });
      } else {
        rejected.push(file.name || mimeType || "file");
      }
    }
    if (rejected.length > 0) {
      setError(`Unsupported file type: ${rejected.join(", ")}`);
    }
    if (accepted.length === 0) return;
    onAccept();
    setUploadingCount((n) => n + accepted.length);
    for (const { file, mimeType } of accepted) {
      try {
        const uploaded = await uploadAttachment(sessionId, file, mimeType);
        setAttachments(composerDrafts.appendAttachment(sessionId, uploaded));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setUploadingCount((n) => Math.max(0, n - 1));
      }
    }
  }

  /** Attach the files pasted into the prompt; false when the paste holds none, to paste as text. */
  function pasteFiles(e: ClipboardEvent<HTMLElement>): boolean {
    if (!canAttach) return false;
    const files: File[] = [];
    for (const item of e.clipboardData.items) {
      if (item.kind !== "file") continue;
      const file = item.getAsFile();
      if (file) files.push(file);
    }
    if (files.length === 0) return false;
    e.preventDefault();
    void attachFiles(files);
    return true;
  }

  /** Handlers for the element files can be dropped on. */
  const dropTarget = {
    onDragOver(e: DragEvent<HTMLElement>) {
      if (!canAttach || !e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setDragging(true);
    },
    onDragLeave(e: DragEvent<HTMLElement>) {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
    },
    onDrop(e: DragEvent<HTMLElement>) {
      if (!canAttach || e.dataTransfer.files.length === 0) return;
      e.preventDefault();
      setDragging(false);
      void attachFiles([...e.dataTransfer.files]);
    },
  };

  /** Attach the files chosen in a file `<input>`, and reset it so the same file can be chosen again. */
  function pickFiles(e: ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files ? [...e.target.files] : [];
    e.target.value = "";
    if (picked.length > 0) void attachFiles(picked);
  }

  function update(next: (prev: PromptAttachment[]) => PromptAttachment[]) {
    setAttachments((prev) => {
      const list = next(prev);
      composerDrafts.saveAttachments(sessionId, list);
      return list;
    });
  }

  return {
    attachments,
    uploadingCount,
    error,
    dragging,
    canAttach,
    pasteFiles,
    dropTarget,
    pickFiles,
    /** Remove the attachment `id`. */
    remove: (id: string) => update((prev) => prev.filter((item) => item.id !== id)),
    /** Put `list` before the current attachments, as editing a queued prompt does. */
    prepend: (list: PromptAttachment[]) => update((prev) => [...list, ...prev]),
    /** Empty the list and its error after a send; the saved draft is cleared by the caller. */
    clear() {
      setAttachments([]);
      setError(null);
    },
  };
}
