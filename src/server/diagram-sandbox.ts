/**
 * Draws diagrams in a QuickJS sandbox compiled to WebAssembly: submitted draw functions and the
 * `<Diagram draw={...}>` of `.mdx` files. The code there has no Node, files, or network; its only
 * ways out are text widths and Lucide icons. One sandbox with the engine loaded serves the whole
 * server, with a time limit, a stack limit, and a memory cap.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import RELEASE_SYNC from "@jitl/quickjs-wasmfile-release-sync";
import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSContext,
  type QuickJSHandle,
} from "quickjs-emscripten-core";
import type { CompiledDiagram } from "../diagram/drawing.ts";
import { drawFailed } from "../diagram/figure.ts";
import { diagnosticCodes } from "../document/diagnostic.ts";
import type { FontSpec } from "../figure/font.ts";
import type { ArtifactDiagnostic } from "../protocol/ws-ui.ts";
import { explainDrawError } from "./draw-error.ts";
import { fontMeasure } from "./font-measure.ts";
import { lucideIcons } from "./lucide-icons.ts";

/** File name of the bundled engine the server build writes beside `dist/server.js`. */
export const DIAGRAM_ENGINE_FILE = "diagram-engine.js";

/** Uses `path.join`, since Vite would inline a `new URL(..., import.meta.url)` asset. */
const here = path.dirname(fileURLToPath(import.meta.url));

const DRAW_MS = 1000;
/** Time the draws of one file may take together, so a file cannot stall the server for long. */
const FILE_MS = 3000;
/** WebAssembly pages of 64 KiB: 16 MiB to start, 256 MiB at most. */
const MEMORY_PAGES = { initial: 256, maximum: 4096 };
/** A sandbox whose memory grew past this is replaced, since WebAssembly memory never shrinks. */
const RETIRE_BYTES = 64 * 1024 * 1024;
const STACK_BYTES = 256 * 1024;
/** Text the draws of one file may measure, in characters, since the server caches every width. */
const MEASURE_CHARS = 100_000;
/** The largest drawing a draw may return, as JSON characters. */
const RESULT_CHARS = 8_000_000;

/**
 * Width in units a diagram shows at full size in a chat: the 960 px frame less the figure card's
 * 16 px padding and 1 px border on each side (`src/web/diagram/diagram.tsx`).
 */
const drawingRoom = 926;

const drawTooSlow = "draw did not finish in 1 second. Check its loops.";
const fileTooSlow = `Stopped: the file's diagrams took over ${FILE_MS / 1000} s together.`;

export interface CompileArtifactResult {
  ok: boolean;
  compiled?: unknown;
  diagnostics: ArtifactDiagnostic[];
}

/** Draws one source; never throws, since a failure comes back as a diagnostic. */
export type DrawDiagram = (source: string) => Promise<CompileArtifactResult>;

/** What the draws of one file have used of their shared limits. */
interface Budget {
  spentMs: number;
  measuredChars: number;
}

/**
 * Run `use` with a `draw` on the server's sandbox. Each draw may run 1 s; the draws of one `use`
 * share 3 s and 100,000 characters of measured text.
 */
export function withDiagramSandbox<T>(use: (draw: DrawDiagram) => Promise<T>): Promise<T> {
  const budget: Budget = { spentMs: 0, measuredChars: 0 };
  return use(async (source) => {
    const trimmed = source.trim();
    const rejected = rejectDiagramSource(trimmed);
    if (rejected) return rejected;
    for (;;) {
      const box = await sandbox();
      // A draw that ran while this one waited may have retired the sandbox.
      if (!box.retired) return box.draw(trimmed, budget);
    }
  });
}

interface Sandbox {
  /** Set once the sandbox is replaced; it draws no more. */
  retired: boolean;
  draw: (trimmed: string, budget: Budget) => CompileArtifactResult;
}

let shared: Promise<Sandbox> | undefined;

/** The server's sandbox, started on first use; a failed start is retried on the next call. */
function sandbox(): Promise<Sandbox> {
  shared ??= openSandbox().catch((err) => {
    shared = undefined;
    throw err;
  });
  return shared;
}

async function openSandbox(): Promise<Sandbox> {
  const memory = new WebAssembly.Memory(MEMORY_PAGES);
  const [engine, module] = await Promise.all([
    engineSource(),
    newQuickJSWASMModuleFromVariant(newVariant(RELEASE_SYNC, { wasmMemory: memory })),
  ]);
  const runtime = module.newRuntime();
  runtime.setMaxStackSize(STACK_BYTES);
  let deadline = Number.POSITIVE_INFINITY;
  runtime.setInterruptHandler(() => Date.now() > deadline);
  const vm = runtime.newContext();

  const { measure, uncovered } = fontMeasure();
  const icons = lucideIcons();
  let budget: Budget = { spentMs: 0, measuredChars: 0 };
  define(vm, "__measure", (text, font) => {
    const value = vm.getString(text);
    budget.measuredChars += value.length;
    if (budget.measuredChars > MEASURE_CHARS) {
      throw new Error("The file's diagrams measure too much text.");
    }
    return vm.newNumber(measure(value, fontSpec(JSON.parse(vm.getString(font)))));
  });
  define(vm, "__icon", (name) => {
    const body = icons.body(vm.getString(name));
    return body === undefined ? vm.undefined : vm.newString(body);
  });
  vm.unwrapResult(
    vm.evalCode(`globalThis.__iconNames = ${JSON.stringify(icons.names)};\n${engine}`),
  ).dispose();

  const box: Sandbox = {
    retired: false,
    draw(trimmed, useBudget) {
      const limit = Math.min(DRAW_MS, FILE_MS - useBudget.spentMs);
      if (limit <= 0) return diagramResult(drawFailed(fileTooSlow));
      budget = useBudget;
      const start = Date.now();
      deadline = start + limit;
      uncovered.clear();
      try {
        return diagramResult(call(vm, trimmed, limit < DRAW_MS), uncovered);
      } catch (error) {
        // The instance aborted (most likely out of memory) or broke the engine; start over.
        retire();
        return diagramResult(
          drawFailed(
            error instanceof WebAssembly.RuntimeError
              ? `Stopped: the diagram used over ${MEMORY_PAGES.maximum / 16} MB.`
              : `The diagram sandbox failed and was restarted: ${explainDrawError(error)}`,
          ),
        );
      } finally {
        deadline = Number.POSITIVE_INFINITY;
        useBudget.spentMs += Date.now() - start;
        if (memory.buffer.byteLength > RETIRE_BYTES) retire();
      }
    },
  };
  const retire = () => {
    if (box.retired) return;
    box.retired = true;
    // Only the current sandbox can retire, since a retired one draws no more.
    shared = undefined;
    try {
      vm.dispose();
      runtime.dispose();
    } catch {
      // An aborted instance fails to free; dropping it frees its memory.
    }
  };
  return box;
}

/**
 * Evaluate a draw source and pass its value to the engine's `drawDiagram`. `fileLimited` says the
 * file's budget, not the draw's, would cut it short.
 */
function call(vm: QuickJSContext, trimmed: string, fileLimited: boolean): CompiledDiagram {
  const failed = (handle: QuickJSHandle) => {
    const error = vm.dump(handle) as { name?: string; message?: string } | undefined;
    handle.dispose();
    if (error?.name === "InternalError" && error.message === "interrupted") {
      return drawFailed(fileLimited ? fileTooSlow : drawTooSlow);
    }
    return drawFailed(explainDrawError(error));
  };
  const draw = vm.evalCode(`"use strict";(${trimmed})`, "draw.js");
  if (draw.error) return failed(draw.error);
  const fn = vm.getProp(vm.global, "drawDiagram");
  const room = vm.newNumber(drawingRoom);
  const result = vm.callFunction(fn, vm.undefined, draw.value, room);
  for (const handle of [fn, draw.value, room]) handle.dispose();
  if (result.error) return failed(result.error);
  const json = vm.getString(result.value);
  result.value.dispose();
  if (json.length > RESULT_CHARS) return drawFailed("The diagram is too large to show.");
  return JSON.parse(json) as CompiledDiagram;
}

/**
 * A draw's icon table rebuilt outside the sandbox: each name it uses that Lucide has, with
 * Lucide's own SVG. The browser inserts these bodies as markup, and draw code can replace any
 * function in the sandbox, `__icon` included, so no body from there is kept.
 */
function lucideTable(icons: unknown): Record<string, string> {
  const table: Record<string, string> = {};
  if (!icons || typeof icons !== "object") return table;
  for (const name of Object.keys(icons)) {
    const body = lucideIcons().body(name);
    if (body !== undefined) table[name] = body;
  }
  return table;
}

/** Define a host function on the sandbox's global object. */
function define(
  vm: QuickJSContext,
  name: string,
  fn: (...args: QuickJSHandle[]) => QuickJSHandle,
): void {
  const handle = vm.newFunction(name, fn);
  vm.setProp(vm.global, name, handle);
  handle.dispose();
}

/** A font from the sandbox, checked, since its code may call `__measure` itself. */
function fontSpec(value: unknown): FontSpec {
  const font = value as Partial<FontSpec> | null;
  if (
    typeof font?.family !== "string" ||
    typeof font.size !== "number" ||
    typeof font.weight !== "number"
  ) {
    throw new Error("A font needs a family, a size, and a weight.");
  }
  return { family: font.family, size: font.size, weight: font.weight, tabular: !!font.tabular };
}

let engine: Promise<string> | undefined;

/**
 * The engine's source: the file the server build wrote, or else bundled from `src/` (dev and
 * tests). A failed load is retried on the next call.
 */
function engineSource(): Promise<string> {
  engine ??= (async () => {
    const built = path.join(here, DIAGRAM_ENGINE_FILE);
    return existsSync(built) ? readFileSync(built, "utf8") : bundleDiagramEngine();
  })().catch((err) => {
    engine = undefined;
    throw err;
  });
  return engine;
}

/** Bundle `diagram-engine.ts` into one script for the sandbox, with Vite (a dev dependency). */
export async function bundleDiagramEngine(): Promise<string> {
  const { build } = await import("vite");
  const result = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      minify: false,
      target: "es2022",
      lib: { entry: path.join(here, "diagram-engine.ts"), formats: ["iife"], name: "engine" },
    },
  });
  const output = Array.isArray(result) ? result[0] : result;
  if (!output || !("output" in output)) throw new Error("Vite did not bundle the diagram engine.");
  return output.output[0].code;
}

/** A failed result for a trimmed draw source that is empty or raw SVG, else undefined. */
function rejectDiagramSource(trimmed: string): CompileArtifactResult | undefined {
  if (!trimmed) {
    return {
      ok: false,
      diagnostics: [
        {
          severity: "error",
          code: "EMPTY_SOURCE",
          message:
            "Diagram source is empty. Provide a draw function `(d) => { ... }`. Read guide `diagram` for the builder API.",
        },
      ],
    };
  }
  if (/^<svg[\s>]/i.test(trimmed)) {
    return {
      ok: false,
      diagnostics: [
        {
          severity: "error",
          code: "DRAW_FAILED",
          message:
            "Diagram source must be a JavaScript draw function `(d) => { ... }`, not raw SVG. Read guide `diagram` for the builder API.",
        },
      ],
    };
  }
  return undefined;
}

/**
 * The result of a compiled drawing, with a `FONT_FALLBACK` warning for the `uncovered` characters
 * its text measured that the web app's fonts do not have.
 */
function diagramResult(
  drawing: CompiledDiagram,
  uncovered: ReadonlySet<string> = new Set(),
): CompileArtifactResult {
  drawing.icons = lucideTable(drawing.icons);
  if (uncovered.size > 0) {
    const characters = [...uncovered];
    drawing.diagnostics.push({
      code: "FONT_FALLBACK",
      message: `The text has ${characters.map((c) => `"${c}"`).join(", ")}, which the web app's fonts do not have. Use characters the fonts have, such as "->" for "→".`,
      ids: [],
      subject: characters.join(""),
    });
  }
  const diagnostics: ArtifactDiagnostic[] = drawing.diagnostics.map((d) => ({
    severity: diagnosticCodes[d.code].severity,
    code: d.code,
    message: d.message,
  }));
  return {
    ok: drawing.ok,
    ...(drawing.ok ? { compiled: drawing } : {}),
    diagnostics,
  };
}
