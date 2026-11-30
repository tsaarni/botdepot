/** Turns a figure's id into the title its header shows. */

/**
 * The id read as a title: dashes and underscores become spaces and the first letter is capitalized,
 * so `checkout-flow` reads `Checkout flow`. Other letters keep their case, so `API-gateway` stays
 * `API gateway`.
 */
export function figureTitle(id: string): string {
  const words = id.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
