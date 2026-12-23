/** Reading HTTP requests: bodies, path and query parameters, and the session an agent's call names. */
import type { IncomingMessage, ServerResponse } from "node:http";
import { sendJson } from "./responses.ts";

export async function readBinaryBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<Buffer | "too_large"> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer);
    total += buf.length;
    if (total > maxBytes) return "too_large";
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

/** Parse a JSON object request body (empty body becomes `{}`; invalid or non-object JSON fails). */
export async function readJsonObjectBody(
  req: IncomingMessage,
): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false }> {
  const text = await readBodyText(req);
  if (!text) return { ok: true, value: {} };
  const value = parseJsonObject(text);
  return value ? { ok: true, value } : { ok: false };
}

export async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const text = await readBodyText(req);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** `text` parsed as a JSON object, or undefined when it is not valid JSON or not an object. */
export function parseJsonObject(text: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
    return parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/** URL path parameters decoded, or undefined after answering 400 for a malformed `%` escape. */
export function decodeParams(res: ServerResponse, raw: string[]): string[] | undefined {
  try {
    return raw.map(decodeURIComponent);
  } catch {
    sendJson(res, 400, { error: "Malformed URL escape" });
    return undefined;
  }
}

export function parsePositiveInt(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Read a UTF-8 request body and trim surrounding whitespace. */
async function readBodyText(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer));
  }
  return Buffer.concat(chunks).toString("utf8").trim();
}

/** The session an agent's request names in its `x-botdepot-session` header. */
export function sessionIdHeader(req: IncomingMessage): string | undefined {
  const id = req.headers["x-botdepot-session"];
  return typeof id === "string" ? id.trim() || undefined : undefined;
}
