/** The file drawer of the open session: the file it shows, and opening, stepping back and forward, and closing. */
import { useCallback } from "react";
import { openPlace, stepBack, stepForward } from "../data/files/file-history.ts";
import type { FileTarget } from "../data/files/file-links.ts";
import type { OpenFileOptions } from "../data/files/file-viewer-context.tsx";
import { sessionView, updateSessionView, useSessionView } from "../data/state/session-views.ts";

/**
 * The drawer state of `sessionId`, kept in its session view so it survives switching sessions.
 * `back` and `forward` are undefined when there is no place to go; every action does nothing
 * without a session.
 */
export function useFileDrawer(sessionId: string | undefined) {
  const target = useSessionView(sessionId, "openFile");
  const history = useSessionView(sessionId, "fileHistory");

  const openFile = useCallback(
    (next: FileTarget, options?: OpenFileOptions) => {
      if (!sessionId) return;
      if (options?.history === false) {
        updateSessionView(sessionId, { openFile: next });
        return;
      }
      const view = sessionView(sessionId);
      updateSessionView(sessionId, openPlace(view.openFile, view.fileHistory, next));
    },
    [sessionId],
  );

  const move = useCallback(
    (step: typeof stepBack) => {
      if (!sessionId) return;
      const view = sessionView(sessionId);
      const next = view.openFile && step(view.openFile, view.fileHistory);
      if (next) updateSessionView(sessionId, next);
    },
    [sessionId],
  );
  const back = useCallback(() => move(stepBack), [move]);
  const forward = useCallback(() => move(stepForward), [move]);

  // Closing the viewer forgets where it has been.
  const close = useCallback(() => {
    if (sessionId) updateSessionView(sessionId, { openFile: undefined, fileHistory: undefined });
  }, [sessionId]);

  return {
    target,
    openFile,
    back: history?.back.length ? back : undefined,
    forward: history?.forward.length ? forward : undefined,
    close,
  };
}
