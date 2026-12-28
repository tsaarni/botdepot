/** What the diagram eval measures of one diagram without a model. */
import type { Diagnostic } from "../../../src/diagram-next/types.ts";
import { compileNextPicture } from "../../../src/server/documents/diagram-picture.ts";
import { countDefects, type Defects, geometryOf } from "../shared/diagram-defects.ts";
import type { Brief } from "../shared/figures.ts";

export interface Checked {
  source: string;
  ok: boolean;
  /** Of the compiler, and one when the brief asked for steps and there are none. */
  diagnostics: Diagnostic[];
  /** Ids that a step focuses and that name no element. */
  unresolved: string[];
  /** Absent when it does not compile, as `png`. */
  defects?: Defects;
  png?: Uint8Array;
}

function hasSteps(source: string): boolean {
  try {
    return !!(JSON.parse(source) as { steps?: unknown[] }).steps?.length;
  } catch {
    return false;
  }
}

/** Compiles `source` and counts what is wrong with it. */
export async function check(source: string, brief: Brief): Promise<Checked> {
  const { result, file } = await compileNextPicture(source, "light", "png");
  const wantsSteps = brief.fields.get("steps") === "true";
  const isWithoutSteps = wantsSteps && !hasSteps(source);
  return {
    source,
    ok: result.ok,
    diagnostics: [
      ...result.diagnostics,
      ...(isWithoutSteps
        ? [
            {
              severity: "error" as const,
              code: "MISSING_STEPS",
              message: 'Brief requested steps, but the diagram has no "steps" array.',
              ids: [],
            },
          ]
        : []),
    ],
    unresolved: wantsSteps
      ? result.diagnostics.filter(({ code }) => code === "step-focus").flatMap(({ ids }) => ids)
      : [],
    ...(result.scene && { defects: countDefects(geometryOf(result.scene)) }),
    ...(file && { png: file.data }),
  };
}
