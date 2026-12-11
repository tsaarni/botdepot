/**
 * The diagram compiler as it runs inside the QuickJS sandbox, which `diagram-sandbox.ts` bundles
 * this file for. It sets `drawDiagram` on the global object; the sandbox provides `__measure`,
 * `__icon`, and `__iconNames`, its only ways out.
 */
import type { CompiledDiagram } from "../diagram/drawing.ts";
import { compileFigure, drawFailed } from "../diagram/figure.ts";
import { explainDrawError, notAFunction } from "./draw-error.ts";

declare const __measure: (text: string, font: string) => number;
declare const __icon: (name: string) => string | undefined;
declare const __iconNames: string[];

/** Compile the value of a draw source for `room` units of width, as `CompiledDiagram` JSON. */
function drawDiagram(draw: unknown, room: number): string {
  return JSON.stringify(compile(draw, room));
}

function compile(draw: unknown, room: number): CompiledDiagram {
  if (typeof draw !== "function") return drawFailed(notAFunction);
  return compileFigure(
    {
      draw: (d) => {
        try {
          draw(d);
        } catch (error) {
          throw new Error(explainDrawError(error));
        }
      },
      steps: [],
      build: false,
    },
    {
      measure: (text, font) => __measure(text, JSON.stringify(font)),
      icons: { body: (name) => __icon(name), names: __iconNames },
    },
    room,
  );
}

(globalThis as { drawDiagram?: typeof drawDiagram }).drawDiagram = drawDiagram;
