/**
 * The `steps` and `build` keys of a diagram: reading them, and checking them against the laid-out
 * scene, so a step that names a missing element or a step-only element no step shows is reported
 * when the diagram is submitted.
 */
import type { Context, Json } from "./context.ts";
import { stepFocus } from "./step-view.ts";
import type { Scene } from "./types.ts";

/** One step of a walkthrough: the ids it focuses, and its text as Markdown. */
export interface DiagramStep {
  /** Element or group ids. Empty shows the whole figure. */
  focus: string[];
  /** One or two sentences, as inline Markdown. */
  text: string;
}

/** A diagram's walkthrough: its steps in order, and whether the figure grows step by step. */
export interface Walkthrough {
  steps: DiagramStep[];
  build: boolean;
}

const stepKeys = ["focus", "text"];

/** Read `steps` and `build` from the document; a malformed step is reported and left out. */
export function readWalkthrough(doc: Json, ctx: Context): Walkthrough {
  if (doc.build !== undefined && typeof doc.build !== "boolean")
    ctx.error("type", '"build" is true or false.');
  const build = doc.build === true;
  if (doc.steps === undefined) return { steps: [], build };
  if (!Array.isArray(doc.steps)) {
    ctx.error("type", '"steps" is an array of {"focus": "a b", "text": "..."} objects.');
    return { steps: [], build };
  }
  const steps = doc.steps.flatMap((raw, i): DiagramStep[] => {
    const where = `Step ${i + 1}`;
    const step = ctx.object(raw, where);
    if (!step) return [];
    ctx.checkKeys(step, stepKeys, where);
    if (typeof step.text !== "string" || !step.text.trim()) {
      ctx.error("type", `${where} has no "text": one or two sentences on what it shows.`);
      return [];
    }
    if (step.focus !== undefined && typeof step.focus !== "string") {
      ctx.error("type", `${where}: "focus" is ids separated by spaces, such as "api cache".`);
      return [];
    }
    return [{ focus: (step.focus ?? "").split(/\s+/).filter(Boolean), text: step.text.trim() }];
  });
  return { steps, build };
}

/**
 * Check the walkthrough against the scene: focus ids that name no element or group,
 * step-only elements that no step shows, and `build` without steps.
 */
export function checkWalkthrough(
  { steps, build }: Walkthrough,
  scene: Scene,
  ids: string[],
  ends: Record<string, [string, string]>,
  ctx: Context,
) {
  if (build && !steps.length)
    ctx.warn(
      "build-without-steps",
      '"build" reveals the figure step by step, but it has no "steps". Add steps, or remove build.',
    );
  const known = new Set([...ids, ...Object.keys(scene.groups)]);
  steps.forEach((step, i) => {
    for (const id of step.focus)
      if (!known.has(id))
        ctx.error(
          "step-focus",
          `Step ${i + 1} focuses "${id}", which is not an element of this diagram.${ctx.near(id, known)}`,
          [id],
        );
  });
  if (!steps.length) return;
  const shown = steps.map((step) => stepFocus(step.focus, scene.groups, ends).elements);
  const stepOnly = [...scene.shapes, ...scene.wires, ...scene.frames, ...scene.decos]
    .filter((e) => e.stepOnly && e.id)
    .map((e) => e.id as string);
  for (const id of new Set(stepOnly))
    if (!shown.some((elements) => elements.has(id)))
      ctx.warn(
        "step-only-unused",
        `${id} is stepOnly, but no step focuses it, so it never shows. Focus it in a step, or remove stepOnly.`,
        [id],
      );
}
