/** The Markdown file being shown, for components that quote it or load files it names. */
import { createContext, useContext } from "react";
import { type FileTarget, resolveLinkFromFile } from "../../../shared/file-links.ts";

export interface DocumentContextValue {
  /** Absolute path on the session's host; a file name for an artifact's stored copy. */
  path: string;
  /** The git revision the file is shown at. */
  rev?: string;
  /** The artifact whose stored copy is shown. */
  artifactId?: string;
  /** Session whose host owns the file, when it is not the open one. */
  sessionId?: string;
  /** Quote the section under the heading `el`; unset when nothing can be quoted. */
  quoteSection?: (el: HTMLElement) => void;
}

export const DocumentContext = createContext<DocumentContextValue | null>(null);

/** The document around a component, or null in a message. */
export function useDocument(): DocumentContextValue | null {
  return useContext(DocumentContext);
}

/** `target` as the document names it: relative to the document's directory. Unchanged in a message. */
export function targetInDocument(
  document: DocumentContextValue | null,
  target: FileTarget,
): FileTarget {
  return document ? resolveLinkFromFile(target, document.path, document.rev) : target;
}
