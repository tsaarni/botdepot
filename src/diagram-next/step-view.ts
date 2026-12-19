/** What a step focuses, as one place computes it for the view, the checks, and the links. */
export interface StepFocus {
  /** The ids named, containers and categories expanded, and the edges that follow their ends. */
  elements: Set<string>;
  /** A step without `focus`: it shows the whole figure plain, and focuses nothing. */
  whole: boolean;
}

/** How an element looks in a step. "absent" is a step-only element outside its steps. */
export type ElementState = "focus" | "dim" | "hidden" | "absent" | undefined;

/** What decides how each element looks: the steps, the open one, and a legend entry pointed at. */
export interface StepView {
  /** What each step focuses. */
  steps: StepFocus[];
  /** The open step, counted from 0. Undefined shows the whole figure. */
  active: number | undefined;
  /** Hide each element until the first step that focuses it. */
  build: boolean;
  /** Elements shown only while a step focuses them. */
  stepOnly: Set<string>;
  /** The edges that follow their ends: with `build`, hidden while an end is hidden. */
  ends: Map<string, [string, string]>;
  /** The elements of the legend entry the reader points at, which override the step. */
  preview?: string[];
}

/**
 * Focused elements are drawn heavier, the others fade, and with `build` the elements that a later
 * step focuses first are hidden, with the edges that follow them. Step-only ones are absent, and
 * so is an edge while one of its ends is.
 */
export function elementState(element: string, view: StepView): ElementState {
  const endIds = view.ends.get(element);
  if (endIds?.some((end) => ownState(end, view) === "absent")) return "absent";
  return ownState(element, view);
}

/** How `element` looks by its own focus and step-only flag, before its ends count. */
function ownState(element: string, view: StepView): ElementState {
  const { steps, active, build, stepOnly, ends, preview } = view;
  if (preview)
    return preview.includes(element) ? "focus" : stepOnly.has(element) ? "absent" : "dim";
  const current = active === undefined ? undefined : steps[active];
  if (active === undefined || !current || current.whole)
    return stepOnly.has(element) ? "absent" : undefined;
  if (current.elements.has(element)) return "focus";
  if (stepOnly.has(element)) return "absent";
  const later = (id: string) => {
    const first = steps.findIndex((step) => step.elements.has(id));
    return first > active;
  };
  if (build && (later(element) || ends.get(element)?.some(later))) return "hidden";
  return "dim";
}
