/** Per-session seen timestamps and priority classification for unread/attention cues. */
import { useCallback, useEffect } from "react";
import type { SessionInfo, SessionStatus } from "../protocol/ws-ui.ts";
import {
  browserPreferences,
  createStoredValue,
  parseRecord,
  useStoredValue,
} from "./stored-value.ts";

export type SeenMap = Record<string, number>;

/** When the user last saw each session, shared by this browser's tabs. */
const seenSessions = createStoredValue<SeenMap>(browserPreferences, "botdepot:seen", (raw) =>
  parseRecord(raw, (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined)),
);

/** Whether a session is stopped on a permission or input request only the user can answer. */
export function waitsForUser(status: SessionStatus): boolean {
  return status === "waiting_permission" || status === "waiting_input";
}

/**
 * Whether a non-active session has activity newer than the last time the user viewed it. Only a
 * session that stopped to wait for the user, `idle` or `error`, counts: those are the states the
 * drawer marks, so the tab title and drawer dot never count a session the drawer shows as read.
 */
export function isSessionUnread(
  session: SessionInfo,
  activeId: string | null,
  seenAt: SeenMap,
): boolean {
  if (session.id === activeId) return false;
  if (session.status !== "idle" && session.status !== "error") return false;
  const seen = seenAt[session.id] ?? 0;
  return session.updatedAt > seen;
}

/** Format a compact relative age ("now", "1m", "12h", "3d") for single-line drawer rows. */
export function formatShortRelative(ts: number, now = Date.now()): string {
  const sec = Math.max(0, Math.floor((now - ts) / 1000));
  if (sec < 60) return "now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `${days}d`;
}

/** Track seen timestamps in localStorage, syncing across tabs and marking the visible session seen. */
export function useSeenSessions(activeId: string | null, activeUpdatedAt: number | undefined) {
  const seenAt = useStoredValue(seenSessions);

  const markSeen = useCallback((id: string, ts: number) => {
    const prev = seenSessions.get();
    if ((prev[id] ?? 0) < ts) seenSessions.set({ ...prev, [id]: ts });
  }, []);

  useEffect(() => {
    if (!activeId || activeUpdatedAt === undefined) return;
    const sync = () => {
      if (document.visibilityState === "visible") {
        markSeen(activeId, activeUpdatedAt);
      }
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [activeId, activeUpdatedAt, markSeen]);

  return { seenAt, markSeen };
}
