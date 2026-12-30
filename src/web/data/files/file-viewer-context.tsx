/** The context that lets any part of a session open a file in the file drawer. */
import { createContext, useContext } from "react";
import type { FileTarget } from "../../../shared/file-links.ts";

/** `history: false` shows a place without adding a back or forward entry, as walkthrough steps do. */
export interface OpenFileOptions {
  history?: boolean;
}

export interface FileViewerContextValue {
  sessionId: string;
  openFile: (target: FileTarget, options?: OpenFileOptions) => void;
  /** Go to a `#anchor` of the document that shows; unset outside the file drawer. */
  openAnchor?: (anchor: string) => void;
}

export const FileViewerContext = createContext<FileViewerContextValue | null>(null);

export function useFileViewer(): FileViewerContextValue | null {
  return useContext(FileViewerContext);
}
