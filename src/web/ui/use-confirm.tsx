/** `useConfirm`, the state of one `ConfirmPopover` that a component opens for its actions. */
import { type ReactNode, useCallback, useState } from "react";
import { ConfirmPopover, type ConfirmRequest } from "./confirm-popover.tsx";

/**
 * One confirmation at a time. `ask` opens the popover for a request, or closes it when the open
 * one has the same key, as when its trigger is pressed again. Render `popover` where the popover
 * belongs; it is null while nothing is asked.
 */
export function useConfirm(): {
  /** The open request; null while nothing is asked. */
  request: ConfirmRequest | null;
  ask: (request: ConfirmRequest) => void;
  close: () => void;
  popover: ReactNode;
} {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const close = useCallback(() => setRequest(null), []);
  const ask = useCallback(
    (next: ConfirmRequest) => setRequest((current) => (current?.key === next.key ? null : next)),
    [],
  );
  const popover = request && <ConfirmPopover request={request} onClose={close} />;
  return { request, ask, close, popover };
}
