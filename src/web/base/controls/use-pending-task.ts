/** `usePendingTask`: runs one async task at a time and keeps its busy state and error message. */
import { useCallback, useState } from "react";

export interface PendingTask {
  busy: boolean;
  /** The last failure's message; `null` after a success or `clearError`. */
  error: string | null;
  /** Start `task` unless one is running; `onDone` gets its result. */
  run: <T>(task: () => Promise<T>, onDone?: (result: T) => void) => void;
  clearError: () => void;
}

export function usePendingTask(): PendingTask {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = <T>(task: () => Promise<T>, onDone?: (result: T) => void) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    task().then(
      (result) => {
        setBusy(false);
        onDone?.(result);
      },
      (err: unknown) => {
        setBusy(false);
        setError(err instanceof Error ? err.message : String(err));
      },
    );
  };
  const clearError = useCallback(() => setError(null), []);

  return { busy, error, run, clearError };
}
