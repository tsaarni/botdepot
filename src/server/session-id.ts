/** `newSessionId`, which picks ids whose avatars differ from those of existing sessions. */
import { randomBytes } from "node:crypto";
import { AVATAR_COUNT, avatarKey } from "../shared/session-avatar.ts";

/** Random ids drawn at most per call; enough to find a free avatar while most are free. */
const MAX_DRAWS = 256;

/**
 * A new 8-character hex session id not in `existing`, whose avatar no existing session has.
 * Once every avatar is taken it picks one of the least used among the ids it drew.
 */
export function newSessionId(
  existing: Iterable<string>,
  draw: () => string = () => randomBytes(4).toString("hex"),
): string {
  const ids = new Set(existing);
  const uses = new Array<number>(AVATAR_COUNT).fill(0);
  for (const id of ids) uses[avatarKey(id)]++;

  let best: { id: string; uses: number } | undefined;
  for (let i = 0; i < MAX_DRAWS; i++) {
    const id = draw();
    if (ids.has(id)) continue;
    const count = uses[avatarKey(id)];
    if (count === 0) return id;
    if (!best || count < best.uses) best = { id, uses: count };
  }
  if (best) return best.id;
  for (;;) {
    const id = draw();
    if (!ids.has(id)) return id;
  }
}
