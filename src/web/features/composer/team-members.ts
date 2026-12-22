/** `teamMembers`: the sessions linked to a session in either direction. */
import type { TeamMember } from "../../../protocol/ws-ui.ts";

/** A session's guests, then the hosts that are not also its guests: whom its user can `@name`. */
export function teamMembers(
  guests: readonly TeamMember[] | undefined,
  hosts: readonly TeamMember[] | undefined,
): TeamMember[] {
  const guestIds = new Set(guests?.map((g) => g.sessionId));
  return [...(guests ?? []), ...(hosts ?? []).filter((h) => !guestIds.has(h.sessionId))];
}
