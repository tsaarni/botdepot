/** `newSessionId`, which picks ids whose avatars look different from those of existing sessions. */
import { randomBytes } from "node:crypto";
import { avatarDistance, type SessionAvatar, sessionAvatar } from "../shared/session-avatar.ts";

/** Candidate ids drawn per call. */
const DRAWS = 256;

/** An existing session as `newSessionId` weighs it. */
export interface ExistingSession {
  id: string;
  /** Ended sessions only break ties, so they do not use up the most distinct avatars. */
  ended: boolean;
}

/**
 * A new 8-character hex session id not used by `existing`. Of the ids it draws, it returns the one
 * whose avatar is farthest from the closest live session's avatar, then from the closest ended one's.
 */
export function newSessionId(
  existing: Iterable<ExistingSession>,
  draw: () => string = () => randomBytes(4).toString("hex"),
): string {
  const ids = new Set<string>();
  const live: SessionAvatar[] = [];
  const ended: SessionAvatar[] = [];
  for (const s of existing) {
    ids.add(s.id);
    (s.ended ? ended : live).push(sessionAvatar(s.id));
  }
  const nearest = (avatar: SessionAvatar, others: SessionAvatar[]) =>
    Math.min(Infinity, ...others.map((o) => avatarDistance(avatar, o)));

  let best: { id: string; live: number; ended: number } | undefined;
  for (let i = 0; i < DRAWS; i++) {
    const id = draw();
    if (ids.has(id)) continue;
    const avatar = sessionAvatar(id);
    const score = { id, live: nearest(avatar, live), ended: nearest(avatar, ended) };
    if (!best || score.live > best.live || (score.live === best.live && score.ended > best.ended)) {
      best = score;
    }
  }
  if (best) return best.id;
  for (;;) {
    const id = draw();
    if (!ids.has(id)) return id;
  }
}
