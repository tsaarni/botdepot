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
import { CALLS, NOT_THERE, wrapScript } from "./animation-script.ts";

/** WebAssembly pages of 64 KiB: 16 MiB to start, 64 MiB at most. */
const MEMORY_PAGES = { initial: 256, maximum: 1024 };
const STACK_BYTES = 256 * 1024;
/** The arguments of one call, as characters of JSON. */
const CALL_CHARACTERS = 100_000;

/** How a run ended: well, or with a message for the script's author. */
export type RunResult =
  | { ok: true }
  /** `line` is one of the script's, from 1. `late` says that the time was up. */
  | { ok: false; message: string; line?: number; late?: true };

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
    return runScript(runtime, script, limit, call);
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
  const handle = vm.newFunction("call", (name, args) => {
    let answer: { value?: unknown; error?: string };
    try {
      const json = vm.getString(args);
      if (json.length > CALL_CHARACTERS) throw new Error("A call passes too much text.");
      answer = { value: call(vm.getString(name), JSON.parse(json)) };
    } catch (err) {
      answer = { error: (err as Error).message };
    }
    return vm.newString(JSON.stringify(answer));
  });
  vm.setProp(vm.global, "__call", handle);
  handle.dispose();
  vm.unwrapResult(vm.evalCode(STUBS, "stubs.js")).dispose();

  const deadline = Date.now() + limit;
  runtime.setInterruptHandler(() => Date.now() > deadline);
  const result = vm.evalCode(wrapScript(script), "animation.js");
  if (result.error) {
    // Reading what was thrown can run more of the script, so the time limit still holds.
    return explain(vm.dump(result.error) as Partial<Error> | null | undefined, script);
  }
  // Nothing runs after the script, so what waits for a promise would silently be missing.
  if (runtime.hasPendingJob())
    return { ok: false, message: "The script cannot use promises or async functions." };
  return { ok: true };
}

/** The error that a script ended with, in the author's words. */
function explain(thrown: Partial<Error> | null | undefined, script: string): RunResult {
  // Out of memory, the engine often cannot even make an error, and throws null instead.
  if (thrown === null)
    return {
      ok: false,
      message: `The script fails without a message, most likely because it used over ${MEMORY_PAGES.maximum / 16} MB of memory. Check its loops and the length of its texts.`,
    };
  const error = Object(thrown) as { name?: unknown; message?: unknown; stack?: unknown };
  const raw = String(error.message ?? thrown ?? "").slice(0, 1000);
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
  // The parser of Node has passed the script, so this is newer than the sandbox.
  if (error.name === "SyntaxError")
    return { ok: false, message: `The script uses syntax that is too new: ${raw}.`, ...at };
  const early = /^'?([^'\s]+)'? is not initialized$/.exec(raw)?.[1];
  const advice = missing && Object.hasOwn(NOT_THERE, missing) ? NOT_THERE[missing] : undefined;
  const message = missing
    ? `\`${missing}\` is not defined. ${advice ?? "A script has only the calls of the guide and plain JavaScript."}`
    : early
      ? `\`${early}\` is used before it has a value. A variable cannot have the name of a call that it uses.`
      : !raw
        ? "The script fails without a message."
        : raw === "not a function"
          ? "Something that is called here is not a function."
          : /[.!?]$/.test(raw)
            ? raw
            : `${raw}.`;
  return { ok: false, message, ...at };
}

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
    return given(value);
  };
  const given = (value) =>
    Array.isArray(value) ? value.map(given)
    : value && value.thing !== undefined ? thing(value.thing)
    : value;
  const refuse = (key) => {
    throw new Error("What a call returns has no \\"" + String(key) + "\\". Pass it to another call.");
  };
  const isThing = Symbol();
  const needsFunction = (name, build) => {
    if (typeof build !== "function") throw new Error(name + "() needs a function: () => { ... }.");
  };
  const block = (kind, build, delay) => {
    needsFunction(kind, build);
    const depth = call("beginBlock", kind, delay);
    try {
      const result = build();
      if (result instanceof Promise) throw new Error("A block cannot be async.");
      return result;
    } finally {
      // Also when the script catches an error, so that what follows is not in the block.
      call("endBlock", depth);
    }
  };
  // What a call returns stands for a thing on the stage, by its id.
  const thing = (id) => new Proxy({}, {
    get: (_, key) =>
      key === "toJSON" ? () => ({ thing: id })
      : key === isThing ? true
      : key === "id" ? id
      : key === "toString" || key === Symbol.toPrimitive ? () => id
      : refuse(key),
    set: (_, key) => refuse(key),
  });
  let seed = 1;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const api = {
    step: (text, build) => {
      call("step", text);
      try {
        const result = build ? build() : undefined;
        if (result instanceof Promise) throw new Error("A step cannot be async.");
      } finally {
        call("endStep");
      }
    },
    option: (name, values) => values[call("option", name, values)],
    together: (build) => block("together", build),
    inOrder: (build) => block("inOrder", build),
    stagger: (targets, build, options) => {
      needsFunction("stagger", build);
      const every = call("stagger", options);
      const all = Array.isArray(targets) ? targets : call("each", targets);
      block("together", () => {
        for (let i = 0; i < all.length; i += 1) block("inOrder", () => build(all[i], i), i * every);
      });
    },
    // A function gets the old value of its property.
    animate: (targets, to, options) => {
      if (!to || !Object.values(to).some((one) => typeof one === "function")) {
        call("animate", targets, to, options);
        return;
      }
      block("together", () => {
        for (const [target, old] of call("properties", targets))
          call("animate", target, Object.fromEntries(Object.entries(to).map(([key, one]) =>
            [key, typeof one === "function" ? one(old[key]) : one])), options);
      });
    },
    // A function gets what a label says now, as a number when it is one.
    set: (targets, value, options) => {
      const isMap = typeof value !== "function" && targets && typeof targets === "object"
        && !Array.isArray(targets) && !targets[isThing];
      const entries = isMap ? Object.entries(targets) : [[targets, value]];
      if (!entries.some(([, one]) => typeof one === "function")) {
        call("set", targets, value, options);
        return;
      }
      block("together", () => {
        for (const [target, one] of entries)
          if (typeof one !== "function") call("set", target, one, isMap ? value : options);
          else
            for (const [own, text] of call("labels", target)) {
              const number = text.trim() ? Number(text) : NaN;
              call("set", own, one(isFinite(number) ? number : text), isMap ? value : options);
            }
      });
    },
  };
  for (const name of "${CALLS}".split(" ")) api[name] = (...args) => call(name, ...args);
  globalThis.runAnimation = (script) => void script(api);
})()`;
