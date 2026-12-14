/** Numbering of the code links in a reply, and the reader's hovered code link. */
import { createContext } from "react";
import {
  type CodeRange,
  type FileMark,
  parseFileLinkHref,
  parseMarkKind,
  targetRange,
} from "./file-links.ts";

/** A numbered place in a file that a reply links to. */
export interface CodeMark extends FileMark {
  /** The link's path as written in the reply. */
  path: string;
}

function codeLinkKey(path: string, range: CodeRange): string {
  return `${path}#${range.startLine}:${range.startColumn ?? ""}-${range.endLine}:${range.endColumn ?? ""}`;
}

/** `markdown` without fenced code blocks and inline code spans. */
function withoutCode(markdown: string): string {
  const kept: string[] = [];
  let fence: string | null = null;
  for (const line of markdown.split("\n")) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    kept.push(line);
  }
  return kept.join("\n").replace(/(`+)[^`][\s\S]*?\1/g, "");
}

/**
 * Number the file links with a line range in `markdown` from 1, in order of first appearance.
 * Links to the same path and range share a number and the first one's kind; links inside code
 * are skipped. A link title naming a kind (`"bug"`) sets the mark's kind.
 */
export function numberCodeLinks(markdown: string): CodeMark[] {
  const prose = withoutCode(markdown);
  const marks: CodeMark[] = [];
  const seen = new Set<string>();
  const link = /\]\(\s*(?:<([^>]*)>|([^)\s]+))(?:\s+(?:"([^"]*)"|'([^']*)'|\(([^)]*)\)))?\s*\)/g;
  for (const match of prose.matchAll(link)) {
    const target = parseFileLinkHref(match[1] ?? match[2]);
    const range = target && targetRange(target);
    if (!target || !range) continue;
    const key = codeLinkKey(target.path, range);
    if (seen.has(key)) continue;
    seen.add(key);
    const kind = parseMarkKind(match[3] ?? match[4] ?? match[5]);
    marks.push({
      number: marks.length + 1,
      path: target.path,
      ...range,
      ...(kind ? { kind } : {}),
    });
  }
  return marks;
}

/** The numbered code links of the reply being rendered; empty outside replies. */
export const CodeMarksContext = createContext<readonly CodeMark[]>([]);

type Listener = () => void;

let hovered: CodeMark | null = null;
const listeners = new Set<Listener>();

/** The code link under the reader's pointer or focus, for the file viewer to show; `null` for none. */
export const hoveredCodeLink = {
  get: (): CodeMark | null => hovered,
  set(mark: CodeMark | null) {
    if (mark === hovered) return;
    hovered = mark;
    for (const listener of listeners) listener();
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
