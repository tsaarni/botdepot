/** Diagram source JSON as agents write it: comments, trailing commas, and a ```json fence allowed. */
import type { Json } from "./context.ts";

/** JSON with comments and trailing commas allowed, or a message that points at the error. */
export function parseSource(source: string): Json | string {
  const text = relaxed(source.trim().replace(/^```\w*\n|```$/g, ""));
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Json;
    return 'A diagram is one JSON object: {"nodes": {...}, "grid": [...], "edges": [...]}.';
  } catch (error) {
    const message = (error as Error).message;
    const at = Number(/position (\d+)/.exec(message)?.[1]);
    if (!Number.isFinite(at)) return `Not valid JSON: ${message}`;
    const before = text.slice(0, at);
    const line = before.split("\n").length;
    const col = at - before.lastIndexOf("\n");
    return `Not valid JSON at line ${line}, column ${col}: ${message.replace(/ in JSON at.*/, "")}. Near: ${text.slice(Math.max(0, at - 30), at + 10).replace(/\s+/g, " ")}`;
  }
}

/** Drop line and block comments, then trailing commas, outside strings. */
function relaxed(text: string): string {
  return strip(strip(text, true), false);
}

/** One pass over `text` that copies strings as they are: drops comments, or else trailing commas. */
function strip(text: string, comments: boolean): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (ch === '"') {
      const start = i;
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++;
      out += text.slice(start, i + 1);
    } else if (comments && ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (comments && ch === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2) + 1 || text.length;
    } else if (!comments && ch === ",") {
      const next = /^\s*(.)/.exec(text.slice(i + 1))?.[1];
      if (next !== "]" && next !== "}") out += ch;
    } else out += ch;
  }
  return out;
}
