/** Per-session seen timestamps and priority classification for unread/attention cues. */
import { useCallback, useEffect, useState } from "react";
import type { SessionInfo } from "../protocol/ws-ui.ts";

const STORAGE_KEY = "botdepot:seen";

export type SeenMap = Record<string, number>;

function loadSeen(): SeenMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: SeenMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function persistSeen(map: SeenMap) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota / private mode errors.
  }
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
  const [seenAt, setSeenAt] = useState<SeenMap>(loadSeen);

  const markSeen = useCallback((id: string, ts: number) => {
    setSeenAt((prev) => {
      if ((prev[id] ?? 0) >= ts) return prev;
      const next = { ...prev, [id]: ts };
      persistSeen(next);
      return next;
    });
  }, []);

  // Sync seen timestamps across multiple open BotDepot tabs.
  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === STORAGE_KEY) setSeenAt(loadSeen());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Mark the active session seen when visible and when returning to the tab.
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
