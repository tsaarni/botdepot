/** The diagrams and animations of an exported page that a script works on, with their data. */
import type { PageBehavior } from "../../../shared/document-page.ts";
import type { PageDiagram } from "../../views/diagram/svg-diagram-view.tsx";

/**
 * Calls `start` with each diagram or stage that needs `behavior`, and the data in its shadow root.
 * One without a shadow root stays static.
 */
export function eachDiagram<Data = PageDiagram>(
  behavior: PageBehavior,
  start: (host: HTMLElement, root: ShadowRoot, data: Data) => void,
): void {
  for (const host of document.querySelectorAll<HTMLElement>(`[data-behavior~=${behavior}]`)) {
    const root = host.shadowRoot;
    const json = root?.querySelector("script")?.textContent;
    if (root && json) start(host, root, JSON.parse(json));
  }
}
