/**
 * Runs animation scripts in a thread of their own, one at a time. The sandbox cannot interrupt a
 * function of its engine, such as a search through a huge text, so only stopping the thread ends
 * every script. It also keeps the server free while a script runs.
 */
import { Worker } from "node:worker_threads";
import { TOO_LONG } from "./animation-sandbox.ts";
import type { RunAnswer, RunRequest } from "./animation-worker.ts";

/** How long the thread may take to load. */
const START_MS = 10_000;
/** How long after its limit a run is stopped from outside. */
const GRACE_MS = 300;
/** For what the recorder keeps, which the sandbox's own limit does not count. */
const THREAD_MEMORY_MB = 256;

/** `failed`, with the reason, when the thread did not start or ended by itself. */
export type RunOutcome = RunAnswer | { failed: string };

type Message = "ready" | RunOutcome;

/** A thread that has not ended. `hears` gets what it says, and why it ended. */
interface Thread {
  worker: Worker;
  hears: (message: Message) => void;
}

let idle: Thread | undefined;
let last: Promise<unknown> = Promise.resolve();

/** Runs a script after those that wait already. Its limit counts from when it starts. Never rejects. */
export function runAnimation(request: RunRequest): Promise<RunOutcome> {
  const outcome = last
    .then(() => runNow(request))
    .catch((err: Error): RunOutcome => ({ failed: err.message }));
  last = outcome;
  return outcome;
}

async function runNow(request: RunRequest): Promise<RunOutcome> {
  let thread = idle;
  idle = undefined;
  if (!thread) {
    thread = startThread();
    const started = await heard(thread, START_MS);
    if (started !== "ready") {
      await thread.worker.terminate();
      return typeof started === "object" ? started : { failed: "its thread did not start" };
    }
  }
  // An idle thread does not keep the process alive, but one with work does.
  thread.worker.ref();
  thread.worker.postMessage(request);
  const limit = request.limit + GRACE_MS;
  const answer = await heard(thread, limit);
  if (typeof answer === "object" && "result" in answer) {
    thread.worker.unref();
    idle = thread;
    return answer;
  }
  await thread.worker.terminate();
  return typeof answer === "object" ? answer : lateAnswer(limit);
}

/** What `thread` says next, or why it ended; undefined after `limit` milliseconds of silence. */
function heard(thread: Thread, limit: number): Promise<Message | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, limit);
    thread.hears = (message) => {
      clearTimeout(timer);
      resolve(message);
    };
  });
}

/** For a run whose thread had to be stopped. */
const lateAnswer = (spentMs: number): RunAnswer => ({
  result: TOO_LONG,
  spentMs,
  recorded: { start: "", steps: [], content: {}, drawn: {}, edges: {} },
  findings: [],
  content: { x1: 0, y1: 0, x2: 0, y2: 0 },
  options: [],
  warnings: [],
});

function startThread(): Thread {
  // The build puts the thread's file beside the server's.
  const file = `./animation-worker${import.meta.url.endsWith(".ts") ? ".ts" : ".js"}`;
  const worker = new Worker(new URL(file, import.meta.url), {
    resourceLimits: { maxOldGenerationSizeMb: THREAD_MEMORY_MB },
  });
  const thread: Thread = { worker, hears: () => {} };
  worker.on("message", (message) => thread.hears(message));
  worker.on("error", (err: Error) => thread.hears({ failed: err.message }));
  worker.on("exit", () => {
    if (idle === thread) idle = undefined;
    thread.hears({ failed: "its thread ended" });
  });
  return thread;
}
