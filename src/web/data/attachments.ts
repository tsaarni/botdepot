/** Browser-side helpers for prompt attachments: MIME normalization, upload, and URL building. */
import type { PromptAttachment } from "../../protocol/ws-ui.ts";

const EXT_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  txt: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  pdf: "application/pdf",
};

/** Normalize a `File`'s MIME type, falling back to its filename extension when the browser omits it. */
export function resolveFileMimeType(file: Pick<File, "name" | "type">): string {
  const raw = file.type.split(";")[0]?.trim().toLowerCase() ?? "";
  if (raw === "text/x-markdown") return "text/markdown";
  if (raw === "image/jpg") return "image/jpeg";
  if (raw && raw !== "application/octet-stream") return raw;
  const dot = file.name.lastIndexOf(".");
  if (dot >= 0) {
    const ext = file.name.slice(dot + 1).toLowerCase();
    if (ext in EXT_MIME) return EXT_MIME[ext];
  }
  return raw;
}

/** Build the `<input type="file" accept>` value for an agent's accepted MIME types. */
export function filePickerAccept(acceptedTypes: readonly string[]): string {
  const tokens = new Set(acceptedTypes);
  if (tokens.has("text/markdown")) tokens.add(".md");
  return [...tokens].join(",");
}

/** URL to fetch or display an uploaded attachment for a session. */
export function attachmentUrl(sessionId: string, attachmentId: string): string {
  return `/api/sessions/${encodeURIComponent(sessionId)}/attachments/${encodeURIComponent(attachmentId)}`;
}

/** Upload one file to a session's attachment store and return its server-assigned reference. */
export async function uploadAttachment(
  sessionId: string,
  file: File,
  mimeType: string,
): Promise<PromptAttachment> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/attachments`, {
    method: "POST",
    headers: {
      "content-type": mimeType,
      "x-botdepot-ui": "1",
      ...(file.name ? { "x-filename": encodeURIComponent(file.name) } : {}),
    },
    body: file,
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || `Upload failed (${res.status})`);
  }
  return (await res.json()) as PromptAttachment;
}
