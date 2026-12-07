/** `sessionAvatar`, the glyph and hue a session's avatar shows, derived from its id alone. */

/** Number of glyph shapes an avatar can have. */
export const AVATAR_SHAPES = 8;

/**
 * Hue angles (OKLCH degrees) an avatar can have: teal, cyan, blue, violet, and plum, all within the
 * theme's cool range around its indigo accent (275, left out so an avatar never reads as a link).
 * The status hues (error ~20, warning ~80, success ~165) stay clear. Hues this close cannot tell
 * every pair of sessions apart; the glyph shape and the `@name` do, and the hue sets the mood.
 */
export const AVATAR_HUES: readonly number[] = [195, 225, 250, 300, 335];

/** Number of distinct avatars: every shape in every hue. */
export const AVATAR_COUNT = AVATAR_SHAPES * AVATAR_HUES.length;

/** A session's avatar: an index into the shapes and into `AVATAR_HUES`. */
export interface SessionAvatar {
  shape: number;
  hue: number;
}

/** FNV-1a 32-bit hash of `text`. */
function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** The avatar of the session with `id`; the same id always gives the same avatar. */
export function sessionAvatar(id: string): SessionAvatar {
  const h = fnv1a(id);
  return { shape: h % AVATAR_SHAPES, hue: Math.floor(h / AVATAR_SHAPES) % AVATAR_HUES.length };
}

/** A number from 0 to `AVATAR_COUNT - 1` that two sessions share exactly when their avatars match. */
export function avatarKey(id: string): number {
  const { shape, hue } = sessionAvatar(id);
  return shape * AVATAR_HUES.length + hue;
}
