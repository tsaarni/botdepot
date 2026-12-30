/** Prompt references to parts of a rendered document: selected text and whole sections. */
import type { PromptReference } from "../../../protocol/ws-ui.ts";
import { clipQuote } from "../../data/prompt-references.ts";

type LinesReference = Extract<PromptReference, { kind: "lines" }>;

/** The file a quote comes from. */
export interface QuotedFile {
  path: string;
  rev?: string;
  /** The submitted file whose stored copy is shown; `path` is then its file name. */
  artifactId?: string;
  /** Session whose host owns the file, when it is not the open one. */
  sessionId?: string;
}

/** The first and last source line of `el`, from its `data-lines`. */
function linesOf(el: Element | null | undefined): [number, number] | null {
  const match = /^(\d+)-(\d+)$/.exec(el?.getAttribute("data-lines") ?? "");
  return match ? [Number(match[1]), Number(match[2])] : null;
}

/** The innermost element with source lines around `node`. */
function markedAround(node: Node): Element | null {
  const el = node instanceof Element ? node : node.parentElement;
  return el?.closest("[data-lines]") ?? null;
}

/** Which file `file` is, as a lines reference names it. */
export function fileReference(file: QuotedFile) {
  return {
    path: file.path,
    ...(file.artifactId ? { artifactId: file.artifactId } : {}),
    ...(file.sessionId ? { fromSessionId: file.sessionId } : {}),
    ...(file.rev ? { rev: file.rev } : {}),
  };
}

function reference(
  document: QuotedFile,
  [startLine, endLine]: [number, number],
  text: string,
): LinesReference {
  return {
    kind: "lines",
    ...fileReference(document),
    startLine,
    endLine,
    text,
  };
}

/** `text`, selected as `range`, with the lines of the blocks it touches; null outside any block. */
export function selectedTextQuote(
  document: QuotedFile,
  range: Range,
  text: string,
): LinesReference | null {
  const first = linesOf(markedAround(range.startContainer));
  const last = linesOf(markedAround(range.endContainer));
  if (!first || !last) return null;
  const lines: [number, number] = [Math.min(first[0], last[0]), Math.max(first[1], last[1])];
  return { ...reference(document, lines, clipQuote(text)), rendered: true };
}

/**
 * The section from `heading` to the line before the next heading of its level or higher, or to
 * `totalLines`. Null when the heading has no source lines.
 */
export function sectionQuote(
  document: QuotedFile,
  heading: HTMLElement,
  title: string,
  totalLines: number,
): LinesReference | null {
  const own = linesOf(heading);
  if (!own) return null;
  const level = Number(heading.tagName.slice(1));
  const headings = heading.closest(".prose")?.querySelectorAll("h1, h2, h3, h4, h5, h6") ?? [];
  const next = [...headings].find((el) => {
    const lines = linesOf(el);
    return lines && lines[0] > own[0] && Number(el.tagName.slice(1)) <= level;
  });
  const end = linesOf(next)?.[0];
  const lines: [number, number] = [own[0], Math.max(own[1], end ? end - 1 : totalLines)];
  const { anchor } = heading.dataset;
  return {
    ...reference(document, lines, title),
    section: title,
    ...(anchor ? { anchor } : {}),
  };
}
