/**
 * Runs animation scripts in QuickJS, a JavaScript engine in WebAssembly. A script there has no
 * files, network, clock, or random source: all it can reach are stubs that pass each call out by
 * name, as JSON. It can replace the stubs and pass anything, so `animation-recorder.ts` checks
 * every call.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import RELEASE_SYNC from "@jitl/quickjs-wasmfile-release-sync";
import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSRuntime,
} from "quickjs-emscripten-core";
import { NotRecordable } from "./animation-recorder.ts";
import { wrapScript } from "./animation-script.ts";

/** WebAssembly pages of 64 KiB: 16 MiB to start, 64 MiB at most. */
const MEMORY_PAGES = { initial: 256, maximum: 1024 };
const STACK_BYTES = 256 * 1024;
/** The arguments of one call, as characters of JSON. */
const CALL_CHARACTERS = 100_000;

/** How a run ended: well, or with a message for the script's author. */
export type RunResult =
  | { ok: true }
  /** `line` is one of the script's, from 1. `late` says that the time was up. */
  | { ok: false; message: string; line?: number; late?: true }
  /** The script uses `needs`, which only the browser has. */
  | { ok: false; needs: string };

/** What the stubs pass on: does the call and returns plain data, or throws an error for the author. */
export type CallHost = (name: string, args: unknown) => unknown;

let compiled: Promise<WebAssembly.Module> | undefined;

/** The engine's code, compiled once; a failed load is retried on the next call. */
function engineModule(): Promise<WebAssembly.Module> {
  compiled ??= (async () => {
    const require = createRequire(import.meta.url);
    return WebAssembly.compile(
      readFileSync(require.resolve("@jitl/quickjs-wasmfile-release-sync/wasm")),
    );
  })().catch((err) => {
    compiled = undefined;
    throw err;
  });
  return compiled;
}

/**
 * Runs `script` for about `limit` milliseconds at most, in an engine with memory of its own. Only a
 * function of the engine itself can take longer, so run it where it can be stopped.
 */
export async function runInSandbox(
  script: string,
  size: { width: number; height: number },
  limit: number,
  call: CallHost,
): Promise<RunResult> {
  const engine = await newQuickJSWASMModuleFromVariant(
    newVariant(RELEASE_SYNC, {
      wasmModule: engineModule(),
      wasmMemory: new WebAssembly.Memory(MEMORY_PAGES),
    }),
  );
  // Nothing is disposed: the engine and its memory are garbage as a whole after the run.
  const runtime = engine.newRuntime();
  runtime.setMaxStackSize(STACK_BYTES);
  try {
    return runScript(runtime, script, size, limit, call);
  } catch (err) {
    // How the engine ends without more memory, and without more stack for deeply nested data.
    if (err instanceof WebAssembly.RuntimeError) return { ok: false, message: OUT_OF_MEMORY };
    if (err instanceof RangeError)
      return { ok: false, message: "The script nests calls or data too deep." };
    throw err;
  }
}

export const TOO_LONG: RunResult = {
  ok: false,
  message: "The script takes too long. Check its loops.",
  late: true,
};
const OUT_OF_MEMORY = `The script used over ${MEMORY_PAGES.maximum / 16} MB of memory. Check its loops.`;

function runScript(
  runtime: QuickJSRuntime,
  script: string,
  { width, height }: { width: number; height: number },
  limit: number,
  call: CallHost,
): RunResult {
  const vm = runtime.newContext({
    // Not `Date`. Without `Promise` an async function would break the engine.
    intrinsics: {
      BaseObjects: true,
      Eval: true,
      JSON: true,
      RegExp: true,
      MapSet: true,
      Proxy: true,
      Promise: true,
      TypedArrays: true,
      BigInt: true,
      StringNormalize: true,
    },
  });
  // Kept out here, since a script can catch the error of a call.
  let needs: string | undefined;
  const handle = vm.newFunction("call", (name, args) => {
    let answer: { value?: unknown; error?: string };
    try {
      const json = vm.getString(args);
      if (json.length > CALL_CHARACTERS) throw new Error("A call passes too much text.");
      answer = { value: call(vm.getString(name), JSON.parse(json)) };
    } catch (err) {
      if (err instanceof NotRecordable) needs ??= err.message;
      answer = { error: (err as Error).message };
    }
    return vm.newString(JSON.stringify(answer));
  });
  vm.setProp(vm.global, "__call", handle);
  handle.dispose();
  vm.unwrapResult(vm.evalCode(STUBS, "stubs.js")).dispose();

  const deadline = Date.now() + limit;
  runtime.setInterruptHandler(() => Date.now() > deadline);
  const code = wrapScript(script, `, ${width}, ${height}`);
  const result = vm.evalCode(code, "animation.js");
  if (result.error) {
    // Reading what was thrown can run more of the script, so the time limit still holds.
    const failure = vm.dump(result.error) as Partial<Error> | undefined;
    if (needs === undefined) return explain(failure, script);
  } else {
    result.value.dispose();
    if (needs === undefined && runtime.hasPendingJob()) needs = "promises";
  }
  if (needs !== undefined) return { ok: false, needs: needs.slice(0, 100) };
  return { ok: true };
}

/** What a browser has and the sandbox lacks. */
const BROWSER = new Set(
  "document window self navigator location console fetch setTimeout setInterval clearTimeout clearInterval requestAnimationFrame cancelAnimationFrame queueMicrotask performance crypto Date Intl DOMParser Image Audio URL TextEncoder TextDecoder structuredClone getComputedStyle matchMedia innerWidth innerHeight addEventListener Element HTMLElement SVGElement Node Event WebAssembly WeakRef atob btoa alert".split(
    " ",
  ),
);

/** The error that a script ended with, in the author's words. */
function explain(thrown: Partial<Error> | undefined, script: string): RunResult {
  const error = Object(thrown) as { name?: unknown; message?: unknown; stack?: unknown };
  const raw = String(error.message ?? thrown).slice(0, 1000);
  // The first line is the wrapper's.
  const found = Number(/animation\.js:(\d+)/.exec(String(error.stack))?.[1]) - 1;
  const at = found > 0 && found <= script.split("\n").length ? { line: found } : {};
  if (error.name === "InternalError") {
    if (raw === "interrupted") return TOO_LONG;
    if (raw === "out of memory") return { ok: false, message: OUT_OF_MEMORY };
    if (raw === "stack overflow")
      return { ok: false, message: "A function calls itself without end.", ...at };
  }
  const missing = /^'?([^'\s]+)'? is not defined$/.exec(raw)?.[1];
  if (missing && BROWSER.has(missing)) return { ok: false, needs: missing };
  // The parser of Node has passed the script, so this is newer than the sandbox.
  if (error.name === "SyntaxError") return { ok: false, needs: "syntax that is too new" };
  const message = missing
    ? `\`${missing}\` is not defined.`
    : !raw
      ? "The script fails without a message."
      : raw === "not a function"
        ? "Something that is called here is not a function."
        : /[.!?]$/.test(raw)
          ? raw
          : `${raw}.`;
  return { ok: false, message, ...at };
}

/** The verbs that pass their arguments out as they are. */
const CALLS =
  "el center along icon box token text send move swap connect draw circle cut show hide tone set pulse shake focus";

/**
 * Runs before each script, with `__call`, which it hides. It holds what must be a function inside
 * the sandbox, and leaves every check to the host.
 */
const STUBS = `(() => {
  const out = __call;
  delete globalThis.__call;
  const { parse, stringify } = JSON;
  const call = (name, ...args) => {
    const { value, error } = parse(out(name, stringify(args)));
    if (error !== undefined) throw new Error(error);
    return value && value.thing !== undefined ? thing(value.thing) : value;
  };
  const refuse = (what) => call("unsupported", String(what));
  // What a call returns is an element in the browser, and only an id here.
  const thing = (id) => new Proxy({}, {
    get: (_, key) =>
      key === "toJSON" ? () => ({ thing: id })
      : key === "id" ? id
      : key === "toString" || key === Symbol.toPrimitive ? () => id
      : refuse("the element's " + String(key)),
    set: (_, key) => refuse("the element's " + String(key)),
  });
  const absent = (what) => new Proxy(function () {}, {
    get: () => refuse(what),
    set: () => refuse(what),
    apply: () => refuse(what),
  });
  let seed = 1;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const api = {
    stage: absent("stage"), gsap: absent("gsap"), add: absent("add"), color: absent("color"),
    step: (text, build) => {
      call("step", text);
      const result = build ? build(absent("the step's timeline")) : undefined;
      if (result && typeof result === "object" && result instanceof Promise)
        throw new Error("A step cannot be async.");
      call("endStep");
    },
    option: (name, values) => values[call("option", name, values)],
  };
  for (const name of "${CALLS}".split(" ")) api[name] = (...args) => call(name, ...args);
  globalThis.runAnimation = (script, width, height) => void script({ ...api, width, height });
})()`;
