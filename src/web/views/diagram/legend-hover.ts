/** The legend entries of a diagram's SVG as controls: pointing at or focusing one reports it. */

export const legendHoverCss = /* @__PURE__ */ [
  "[data-legend]{cursor:default;outline:none}",
  "[data-legend]:focus-visible>rect:first-child{stroke:var(--diagram-accent);stroke-width:2}",
].join("");

/**
 * Call `onEntry` with the index of the legend entry under the pointer or with focus, in the SVG
 * under `root`, and with undefined when it is left. Returns the cleanup, which also leaves the
 * entry. It listens on the entries, since moves within a shadow root never reach the page.
 */
export function attachLegendHover(
  root: ShadowRoot,
  onEntry: (entry: number | undefined) => void,
): () => void {
  const entries = root.querySelectorAll<SVGElement>("[data-legend]");
  if (!entries.length) return () => {};
  const leave = () => onEntry(undefined);
  // An entry with keyboard focus takes the highlight back when the pointer leaves.
  const unhover = () => {
    const focused = root.querySelector<SVGElement>("[data-legend]:focus-visible");
    onEntry(focused ? Number(focused.dataset.legend) : undefined);
  };
  for (const el of entries) {
    const enter = () => onEntry(Number(el.dataset.legend));
    el.setAttribute("tabindex", "0");
    el.setAttribute("role", "button");
    el.setAttribute("aria-label", `Highlight ${el.textContent}`);
    // Mouse events, since a tap sends them too and leaves the entry only on the next tap.
    el.addEventListener("mouseenter", enter);
    el.addEventListener("mouseleave", unhover);
    el.addEventListener("focus", enter);
    el.addEventListener("blur", leave);
  }
  // The caller replaces the SVG, and its listeners go with it.
  return leave;
}
