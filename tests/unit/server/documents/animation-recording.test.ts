/** Unit tests for running animation scripts in the sandbox and recording what they do. */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { endOf, momentsAt, stageAt } from "../../../../src/figure/motion.ts";
import { type Playable, type Recording, stateAfter } from "../../../../src/figure/recording.ts";
import { recordingProblem } from "../../../../src/figure/recording-check.ts";
import { StagePicture } from "../../../../src/figure/stage-picture.ts";
import { LocalFileProvider } from "../../../../src/server/base/local-file-provider.ts";
import {
  recordAnimation,
  type ScriptBudget,
  scriptBudget,
} from "../../../../src/server/documents/animation-recording.ts";
import { API } from "../../../../src/server/documents/animation-script.ts";
import { compileFigure } from "../../../../src/server/documents/artifacts.ts";
import { checkDocument } from "../../../../src/server/documents/document-check.ts";
import { stepTextTree } from "../../../../src/server/documents/markdown.ts";
import { getGuide } from "../../../../src/server/prompts/guides.ts";

const inFolder = (folder: string) => readdirSync(folder).map((name) => `${folder}/${name}`);
/** Explanations of one topic each, the tour of the calls, and documents only for this test. */
const EXAMPLES = [
  ...inFolder("docs/animations"),
  "docs/animation-tour.mdx",
  ...inFolder("tests/unit/server/documents/animations"),
];
const dir = mkdtempSync(path.join(os.tmpdir(), "botdepot-animation-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const record = (script: string, budget: ScriptBudget = scriptBudget()) =>
  recordAnimation(script, ["lock"], undefined, budget);
/** The recording of a script on a stage with the boxes `a` and `b`. */
async function recorded(script: string): Promise<Recording> {
  const { recording, diagnostics } = await record(PARTIES + script);
  assert.deepEqual(diagnostics, []);
  assert.ok(recording);
  return recording;
}
const PARTIES = 'box("A", { id: "a", at: [100, 100] }); box("B", { id: "b", at: [500, 100] });\n';
const DIAGRAM = JSON.stringify({
  nodes: { a: "Alpha", b: "Beta", c: "Gamma" },
  grid: ["a b", ". c"],
  gap: 160,
  edges: ["a -> b: says", "b -> c", "a -> c"],
});
/** The recording and the messages of a script on `DIAGRAM`. */
async function onDiagram(js: string, json = DIAGRAM) {
  const { animation, diagnostics } = await compileFigure(
    { source: { json, js }, diagnostics: [] },
    stepTextTree,
  );
  const found = diagnostics.map(({ severity, message }) => `${severity}: ${message}`);
  return { recording: (animation?.playable as Playable | undefined)?.recording, found };
}
/** Where things are after `count` steps, by id. */
function centersAfter(recording: Recording, count: number) {
  const [run] = recording.runs;
  assert.ok(run);
  const state = stateAfter(recording, run, count);
  const picture = new StagePicture(recording, state);
  return (id: string) => {
    const { x, y } = picture.placed(id).center;
    return [Math.round(x), Math.round(y)];
  };
}
const messages = async (script: string) =>
  (await record(script)).diagnostics.map(({ severity, message }) => `${severity}: ${message}`);

describe("the examples", () => {
  for (const file of EXAMPLES)
    it(`${file} records without a finding`, async () => {
      const { diagnostics } = await checkDocument(
        { sessionId: "s1", provider: new LocalFileProvider(process.cwd()) },
        file,
      );
      assert.deepEqual(
        diagnostics.map(({ code, message }) => `${code} ${message}`),
        [],
      );
    });
});

describe("the guide", () => {
  const { content } = getGuide("agent-animation") ?? assert.fail();
  const examples = [...content.matchAll(/^~~~mdx\n(.*?)^~~~$/gms)].map(([, example]) => example);

  it("has only scripts that record without a finding", async () => {
    // A script outside an example would not be recorded here.
    assert.ok(examples.length);
    assert.equal(content.match(/^```js$/gm)?.length, examples.length);
    const file = path.join(dir, "guide.mdx");
    writeFileSync(file, examples.join("\n"));
    const { diagnostics } = await checkDocument(
      { sessionId: "s1", provider: new LocalFileProvider(dir) },
      file,
    );
    assert.deepEqual(diagnostics, []);
  });

  it("describes every call", () => {
    const missing = API.filter((name) => !new RegExp(`\\b${name}[(\`]`).test(content));
    assert.deepEqual(missing, []);
  });
});

describe("a hostile or broken script", () => {
  const TOO_LONG = ["error: The script takes too long. Check its loops."];
  const cases: [what: string, script: string, expected: string[] | RegExp][] = [
    ["loops forever", "try { for (;;) {} } catch {}", TOO_LONG],
    // The engine cannot interrupt its own functions, so the thread must be stopped.
    ["is stuck in the engine", "[].indexOf.call({ length: 2 ** 53 - 1 }, 1);", TOO_LONG],
    ["throws a trap", "throw { get message() { for (;;) {} } };", /^error: /],
    [
      "grows its memory",
      "const all = []; for (;;) all.push('x'.repeat(1000) + all.length);",
      ["error: The script used over 64 MB of memory. Check its loops."],
    ],
    [
      "has no memory left for an error",
      "'a'.repeat(3e7).split('');",
      /^error: The script fails without a message, most likely because it used over 64 MB of memory\./,
    ],
    [
      "calls itself without end",
      "const f = () => f();\nf();",
      ["error: Line 1 of the script: A function calls itself without end."],
    ],
    [
      "names a line that its code does not have",
      'code("one\\ntwo", { id: "walk" }); focus("walk:2-3");',
      ['error: Line 1 of the script: "walk" has the lines 1 to 2, so there is no "walk:2-3".'],
    ],
    [
      "rests what is at rest",
      'box("A", { id: "a" }); step("One.", () => rest("a"));',
      /^warning: rest\("a"\) does nothing: /,
    ],
    [
      "passes a wrong argument",
      'box("A", { id: "a" });\nstep("One.", () => {\n  tone("a", "pink");\n});',
      /^error: Line 3 of the script: tone\(\) needs a color: .*, not "pink"\.$/,
    ],
    [
      "asks for a negative size",
      "dot({ size: -10 });",
      ["error: Line 1 of the script: dot() needs `size` to be a number from 0, not -10."],
    ],
    [
      "names a wrong option",
      'box("A", { colour: "error" });',
      /^warning: box\(\) has no option `colour`\. It takes /,
    ],
    [
      "uses what only a browser has",
      "document.title = 'x';",
      /^error: Line 1 of the script: `?document`? is not defined/,
    ],
    [
      "uses a name of before",
      "circle();",
      ["error: Line 1 of the script: `circle` is not defined. Write `dot()`."],
    ],
    [
      "uses a time of before",
      'box("A", { id: "a" }); step("One.", () => pulse("a", { start: "<" }));',
      [
        "error: Line 1 of the script: pulse() takes no `start`. Calls play in order. Put those that start at the same time in `together(() => { ... })`.",
      ],
    ],
    [
      "moves into a container",
      'const r = row(); box("A", { id: "a", below: r }); move("a", { in: r });',
      [
        "error: Line 1 of the script: move() takes no `in`. To move a thing into a container, use put(thing, container).",
      ],
    ],
    [
      "gives two places",
      'box("A", { at: [1, 2], above: "b" });',
      ["error: Line 1 of the script: box() takes one place, not both `above` and `at`."],
    ],
    [
      "fails with another choice",
      'if (option("PKCE", ["Off", "On"]) === "On") hide("x");',
      [
        'error: Line 1 of the script: Nothing on the stage has the id "x". Ids: none. This happens with "PKCE" set to "On".',
      ],
    ],
    [
      "has too many combinations",
      'for (const name of "abcde") option(name, ["0", "1"]);',
      /The options have over 16 combinations/,
    ],
  ];
  for (const [what, script, expected] of cases)
    it(`that ${what} ends with a clear message, and the next one records`, async () => {
      const found = await messages(script);
      if (expected instanceof RegExp) {
        assert.equal(found.length, 1);
        assert.match(found[0] as string, expected);
      } else assert.deepEqual(found, expected);
      await recorded(`// after: ${what}`);
    });

  it("gains nothing by replacing the stubs", async () => {
    const { steps, runs } = await recorded(
      `JSON.stringify = () => '["evil"]'; Array.prototype.map = null; hide = () => "evil";
       step("One.", () => { send("a->b", "<img src=x>"); hide("a"); });`,
    );
    const step = steps[runs[0]?.steps[0] ?? ""];
    assert.deepEqual(
      step?.items.map((item) => "label" in item && item.label),
      ["<img src=x>"],
    );
    assert.ok(!JSON.stringify(steps).includes("evil"));
  });
});

describe("the time of a document", () => {
  it("records no script after it, and does not remember that", async () => {
    const script = `${PARTIES}// budget`;
    const { diagnostics } = await record(script, { spentMs: 3000 });
    assert.deepEqual(
      diagnostics.map(({ code, message }) => [code, message]),
      [
        [
          "ANIMATION_NOT_RECORDED",
          "The animation could not be recorded: the scripts of this document take too long.",
        ],
      ],
    );
    assert.ok((await record(script)).recording);
  });
});

describe("a recording", () => {
  it("plays calls in order, and blocks as one call", async () => {
    const { steps, runs } = await recorded(
      `step("One.", () => {
         pulse("a", { duration: 1 });
         together(() => {
           pulse("a", { duration: 1 });
           inOrder(() => { wait(0.5); pulse("b", { duration: 1 }); shake("b", { duration: 1 }); });
           stagger("a b", (one) => { shake(one, { duration: 1 }); pulse(one, { duration: 1 }); }, { every: 0.25 });
         });
         set("a", "A");
         together(() => {});
         pulse("a", { duration: 1 });
         try { together(() => { pulse("a", { duration: 1 }); throw new Error("x"); }); } catch {}
         wait(1);
       });`,
    );
    const step = steps[runs[0]?.steps[0] ?? ""];
    assert.deepEqual(
      step?.changes.map(({ at }) => at),
      [0, 1, 1.5, 2.5, 1, 2, 1.25, 2.25, 3.5, 4.5],
    );
    assert.equal(step?.duration, 6.5);
  });

  it("ends as the script's last call says, also when calls play together", async () => {
    const recording = await recorded(
      `const list = row([box("1", { id: "1" })], { id: "list", below: "a" });
       step("One.", () => together(() => {
         inOrder(() => { wait(1); set("a", "first"); tone("a", "error"); hide("b"); });
         set("a", "last");
         tone("a", "success");
         show("b");
         move("1", { at: [300, 200] });
         put("1", list);
       }));`,
    );
    const [run] = recording.runs;
    assert.ok(run);
    const { looks } = stateAfter(recording, run, 1);
    assert.equal(looks.get("a")?.label?.text, "last");
    assert.equal(looks.get("a")?.tone, "success");
    assert.equal(looks.get("b")?.hidden, false);
    assert.deepEqual(centersAfter(recording, 1)("1"), centersAfter(recording, 0)("1"));
  });

  it("lets messages leave as the next step starts, and back again with it", async () => {
    const recording = await recorded(
      `step("One.", () => {
         send("a->b", "goes");
         send("a->b", "kept", { keep: true, dy: 40, id: "kept" });
         move(send("b->a", "placed", { id: "placed" }), { below: "a" });
         send("a->b", "lost", { lost: 0.5, dy: -40, id: "m" });
         send("a->b", "taken", { into: true, id: "taken" });
       });
       step("Two.", () => { pulse("kept"); send("a->b", "same name", { id: "m" }); });`,
    );
    const [run] = recording.runs;
    assert.ok(run);
    const shown = (time: number) => {
      const { items, looks } = stageAt(recording, run, time);
      return items.map(({ id }) => id).filter((id) => !looks.get(id)?.hidden);
    };
    const one = ["a", "b", "token-1", "kept", "placed", "m", "lost-1"];
    const sent = recording.steps[run.steps[0] ?? ""]?.items.flatMap((item) =>
      item.kind === "token" && item.sent ? [item.sent] : [],
    );
    assert.deepEqual(sent?.slice(2), [
      { route: "b->a" },
      { route: "a->b", lost: true },
      { route: "a->b", into: true },
    ]);
    const [end, last] = [endOf(recording, run, 1), endOf(recording, run, 2)];
    assert.deepEqual(shown(end), one);
    assert.deepEqual(shown(last), ["a", "b", "kept", "placed", "m-2"]);
    // They fade along with the first call, and going back plays the same the other way.
    const { looks } = stageAt(recording, run, end + 0.1);
    const opacity = looks.get("m")?.opacity ?? 1;
    assert.ok(opacity > 0 && opacity < 1);
    assert.equal(recording.steps[run.steps[1] ?? ""]?.changes[1]?.at, 0);
    // The name then stands for the new message.
    const again = await recorded(
      `step("1", () => send("a->b", "x", { id: "m" }));
       step("2", () => { send("a->b", "y", { id: "m" }); hide("m"); });`,
    );
    const [only] = again.runs;
    assert.ok(only);
    assert.equal(stateAfter(again, only, 2).looks.get("m-2")?.hidden, true);
    assert.match(
      (
        await messages(
          `${PARTIES}step("1", () => send("a->b", "x", { id: "m" })); step("2", () => pulse("m"));`,
        )
      ).join(),
      /The message "m" left when step 1 was over\. Send it with `keep: true`/,
    );
  });

  it("counts from one number to another, and passes a function what a label says", async () => {
    const { steps, runs } = await recorded(
      `const n = text("1,000 ms", { below: "a" }); const m = text(7, { below: "b" });
       step("One.", () => { set(n, "2,500 ms"); set(m, (now) => now + 1); set(m, (now) => now * 2); set("a", (now) => now + "!"); });`,
    );
    const changes = steps[runs[0]?.steps[0] ?? ""]?.changes ?? [];
    const labels = changes.flatMap((change) => ("label" in change ? [change] : []));
    assert.deepEqual(
      labels.map(({ label }) => label),
      ["2,500 ms", "8", "16", "A!"],
    );
    assert.equal(labels[0]?.counts?.length, 24);
    assert.deepEqual(labels[0]?.counts?.slice(0, 3), ["1,000 ms", "1,063 ms", "1,125 ms"]);
    assert.equal(labels[1]?.counts, undefined);
    assert.deepEqual(labels[2]?.counts, ["8", "9", "10", "11", "12", "13", "14", "15"]);
  });

  it("keeps line breaks in boxes, texts, and notes, and makes room for them", async () => {
    const recording = await recorded(
      `box("One\\n  two words", { id: "m", below: "a" });
       box("One\\ntwo", { id: "s", below: "b", size: [90, 64] });
       token("5\\n6", { id: "t", at: [300, 300] });
       step("One.", () => set("m", "One\\ntwo\\nthree"));`,
    );
    const { items, changes } = recording.steps[recording.runs[0]?.steps[0] ?? ""] ?? {};
    const all = [...Object.values(recording.steps).flatMap((one) => one.items), ...(items ?? [])];
    const find = (id: string) => all.find((item) => item.id === id) as { label: string; h: number };
    assert.equal(find("m").label, "One\ntwo words");
    assert.ok(find("m").h > 75, `three lines need more than ${find("m").h}`);
    assert.equal(find("s").label, "One\ntwo");
    assert.equal(find("t").label, "5 6");
    assert.ok(changes?.some((one) => "label" in one && one.label === "One\ntwo\nthree"));
  });

  it("colors a mark of a text", async () => {
    const json = '{"nodes": {"t": {"text": "GET /shop", "marks": {"m": "/shop"}}}, "grid": ["t"]}';
    const { animation } = await compileFigure(
      {
        source: { json, js: 'tone("t.m", "warning"); step("One.", () => pulse("t.m"));' },
        diagnostics: [],
      },
      stepTextTree,
    );
    assert.match(JSON.stringify(animation), /mark[^>]*tone-warning[^>]*><path class=\\"body/);
  });

  it("gives the state after each step", async () => {
    const recording = await recorded(
      `step("One.", () => { send("a->b", "5", { id: "m" }); });
       step("Two.", () => { move("a", { at: [200, 300] }); set("b", "New"); tone("b", "error"); });`,
    );
    const run = recording.runs[0];
    assert.ok(run);
    const looks = (count: number) => stateAfter(recording, run, count).looks;
    assert.equal(looks(1).get("m")?.hidden, false);
    // The message stops beside the box that gets it.
    const [x = 0] = looks(1).get("m")?.center ?? [];
    assert.ok(x > 400 && x < 480, `the message is at ${x}`);
    assert.equal(looks(2).get("m")?.hidden, true);
    assert.deepEqual(looks(2).get("a")?.center, [200, 300]);
    assert.equal(looks(2).get("b")?.label?.text, "New");
    assert.equal(looks(2).get("b")?.tone, "error");
  });

  it("stops a message before the arrowhead at its end", async () => {
    // Between the message and the end of its way, where one that is taken in goes.
    const room = (recording: Recording | undefined) => {
      const [run] = recording?.runs ?? [];
      assert.ok(recording && run);
      const picture = new StagePicture(recording, stateAfter(recording, run, 1));
      const [m, end] = [picture.placed("m"), picture.placed("end")];
      return Math.abs(end.center.x - m.center.x) - m.w / 2;
    };
    const step = (route: string) =>
      `step("One.", () => { send("${route}", "x", { id: "m" }); send("${route}", "x", { id: "end", into: true }); });`;
    const HEAD = 10;
    assert.ok(room((await onDiagram(step("a->b"))).recording) > HEAD);
    // No arrowhead is where a reply ends.
    assert.ok(room((await onDiagram(step("b->a"))).recording) < HEAD);
    // The way of a line that a script draws ends inside its arrowhead, so count from the box.
    const onLine = async (options: string) => {
      const { recording } = await record(
        `${PARTIES}connect("a", "b", ${options}); ${step("a->b")}`,
      );
      const [run] = recording?.runs ?? [];
      assert.ok(recording && run);
      const picture = new StagePicture(recording, stateAfter(recording, run, 1));
      const [m, b] = [picture.placed("m"), picture.placed("b")];
      return b.center.x - m.center.x - (b.w + m.w) / 2;
    };
    assert.ok((await onLine("{}")) > HEAD);
    assert.ok((await onLine("{ head: false }")) < HEAD);
  });

  it("plays without a jump into the state after each step", async () => {
    const recording = await recorded(
      `const m = connect("a", "b", { label: "x" }); const n = text("10", { below: "b" });
       step("One.", () => {
         send("a->b", "5", { id: "m" });
         set("b", "New");
         together(() => { tone("b", "error"); set("b", "Newer"); });
         together(() => { move("a", { at: [200, 300], bend: 40 }); pulse("a"); });
         send("b->a", "lost", { lost: 0.5, dy: -40 });
         send("b->a", "in", { into: true, speed: "fast" });
         connect("a", "b", { id: "part", lost: 0.5, bend: 40 });
         focus("a");
       });
       step("Two.", () => { hide(m); show(m); shake("b"); shape("M10 10 L90 90", { id: "d" }); set(n, "99"); focus(); });`,
    );
    const run = recording.runs[0];
    assert.ok(run);
    const drawn = (moment: ConstructorParameters<typeof StagePicture>[1]) => {
      const picture = new StagePicture(recording, moment);
      return moment.items.map((item) => [
        item.id,
        picture.item(item),
        picture.label(item.id, item),
        item.kind === "line" && picture.line(item),
        picture.share(item.id),
      ]);
    };
    for (const [i, key] of run.steps.entries()) {
      const step = recording.steps[key];
      assert.ok(step);
      const end = drawn(stateAfter(recording, run, i + 1));
      assert.deepEqual(drawn(momentsAt(stateAfter(recording, run, i), step, step.duration)), end);
      assert.deepEqual(drawn(stageAt(recording, run, endOf(recording, run, i + 1))), end);
      // Just before the end nothing is far from where it will be.
      const almost = stageAt(recording, run, endOf(recording, run, i + 1) - 0.001);
      for (const { id } of almost.items) {
        const [x = 0, y = 0] = almost.looks.get(id)?.center ?? [];
        const [endX = 0, endY = 0] = stateAfter(recording, run, i + 1).looks.get(id)?.center ?? [];
        assert.ok(Math.hypot(x - endX, y - endY) < 1, `${id} jumps at the end of step ${i + 1}`);
      }
    }
  });

  it("draws a label that was made smaller, and keeps its own size for the player", async () => {
    const { animation } = await compileFigure(
      {
        source: {
          json: '{"nodes": {"a": {"box": "A", "width": 60}}}',
          js: 'set("a", "A much longer text"); step("One.", () => set("a", "B"));',
        },
        diagnostics: [],
      },
      stepTextTree,
    );
    assert.ok(animation);
    const { stage } = animation.playable as Playable;
    const [, shown, own] =
      /font-size="([\d.]+)" data-size="([\d.]+)"[^>]*>A much/.exec(stage) ?? [];
    assert.ok(Number(shown) < Number(own), `${shown} is not below ${own}`);
  });

  it("leaves the looks from before a step as they were", async () => {
    const recording = await recorded(
      'step("One.", () => focus("a")); step("Two.", () => focus("b"));',
    );
    const [run] = recording.runs;
    const step = recording.steps[run?.steps[1] ?? ""];
    assert.ok(run && step);
    const before = stateAfter(recording, run, 1);
    const looks = structuredClone(before.looks);
    momentsAt(before, step, step.duration);
    assert.deepEqual(before.looks, looks);
  });

  it("in the background waits for those that somebody waits for", async () => {
    const ended: string[] = [];
    const run = (name: string, budget: ScriptBudget) =>
      record(`${PARTIES}option("${name}", ["1", "2", "3"]);`, budget).then(() => ended.push(name));
    await Promise.all([
      run("old", { spentMs: 0, inBackground: true }),
      run("new", scriptBudget()),
      run("newer", scriptBudget()),
    ]);
    assert.deepEqual(ended, ["new", "newer", "old"]);
  });

  it("has a run for each choice and keeps equal steps once", async () => {
    const { options, runs, steps } = await recorded(
      `const on = option("PKCE", ["Off", "On", "Off"]) === "On";
       step("Same.", () => pulse("a"));
       step(on ? "Safe." : "Stolen.", () => pulse("b"));`,
    );
    assert.deepEqual(options, [{ name: "PKCE", values: ["Off", "On"] }]);
    assert.deepEqual(
      runs.map(({ choices }) => choices),
      [[["PKCE", "Off"]], [["PKCE", "On"]]],
    );
    assert.equal(runs[0]?.steps[0], runs[1]?.steps[0]);
    // The first picture, the step they share, and one each.
    assert.equal(Object.keys(steps).length, 4);
  });
});

describe("rows, columns, and grids", () => {
  it("close up when what was taken leaves, and make room", async () => {
    const recording = await recorded(
      `const queue = row(["1", "2", "3"].map((n) => box(n, { id: n, size: [40, 40] })), { below: "a", gap: 40 });
       const next = take(queue, 0);
       step("Taken.", () => pulse(next));
       step("Gone.", () => move(next, { at: [300, 300] }));
       step("Back.", () => put(next, queue, 1));
       step("Traded.", () => swap("2", "3"));
       step("New.", () => replace("1", box("4", { id: "4", size: [40, 40] })));`,
    );
    const order = (count: number) => {
      const center = centersAfter(recording, count);
      // Three boxes of 40 with 8 between them, around the middle of `a`.
      return ["1", "2", "3"].map((id) => ((center(id)[0] as number) - 52) / 48);
    };
    assert.deepEqual(order(1), [0, 1, 2]);
    assert.deepEqual(order(2).slice(1), [0, 1]);
    assert.deepEqual(order(3), [1, 0, 2]);
    assert.deepEqual(order(4), [1, 2, 0]);
    const center = centersAfter(recording, 5);
    assert.deepEqual(center("4"), center("1"));
    // One that is in the same container, before the old one, leaves its own place.
    const same = await recorded(
      `const r = row(["1", "2", "3"].map((n) => box(n, { id: n, size: [40, 40] })), { below: "a", gap: 40 });
       step("One.", () => replace("2", "1"));`,
    );
    const [before, after] = [centersAfter(same, 0), centersAfter(same, 1)];
    assert.deepEqual([after("1"), after("3")], [before("1"), before("2")]);
    // The things that move do so together.
    const step = recording.steps[recording.runs[0]?.steps[1] ?? ""];
    assert.equal(new Set(step?.changes.map(({ at }) => at)).size, 1);
  });

  it("have their full size from the start, so that nothing beside them is covered", async () => {
    const recording = await recorded(
      `token("1", { id: "t", below: "a" });
       token("beside", { rightOf: "t", id: "beside" });
       const left = column([], { at: [200, 300] });
       column([], { rightOf: left, id: "right", title: "Right" });
       step("One.", () => { set("t", "a much longer text"); token("another long text", { in: left }); });`,
    );
    const [run] = recording.runs;
    assert.ok(run);
    const { items } = stateAfter(recording, run, 1);
    const find = (id: string) => {
      const item = items.find((one) => one.id === id);
      assert.ok(item && "x" in item);
      return item;
    };
    const right = (id: string) => find(id).x + find(id).w / 2;
    assert.ok(right("t") < find("beside").x - find("beside").w / 2);
    assert.ok(right("column-1") < find("right").x - find("right").w / 2);
  });

  it("keep the outline of a slot clear of the largest thing in it", async () => {
    const recording = await recorded(
      `const stack = column([box("1", { id: "1" }), box("2", { id: "2" })], { slots: 3, below: "a", id: "stack" });
       step("Longer.", () => set("1", "a much longer label"));`,
    );
    const [run] = recording.runs;
    assert.ok(run);
    const { items } = stateAfter(recording, run, 1);
    const [stack, ...things] = ["stack", "1", "2"].map((id) => items.find((one) => one.id === id));
    assert.ok(stack?.kind === "frame");
    const { slots = [] } = stack;
    const widest = Math.max(...things.map((thing) => (thing?.kind === "box" ? thing.w : 0)));
    for (const [i, thing] of things.entries()) {
      const slot = slots[i];
      assert.ok(slot && thing?.kind === "box");
      assert.deepEqual([slot.w - widest, slot.h - thing.h], [8, 8]);
      assert.deepEqual([stack.x + slot.x, stack.y + slot.y], [thing.x, thing.y]);
    }
  });

  it("take their things along, and cannot hold more than their slots", async () => {
    const recording = await recorded(
      `const pair = row([box("1", { id: "1" })], { slots: 2, at: [300, 200], id: "pair" });
       step("Down.", () => move(pair, { at: [300, 260] }));`,
    );
    assert.equal(
      (centersAfter(recording, 1)("1")[1] ?? 0) - (centersAfter(recording, 0)("1")[1] ?? 0),
      60,
    );
    assert.match(
      (await messages('const r = row([box("1", { id: "1" })]); swap("1", r);')).join(),
      /"row-1" cannot go into another container/,
    );
    assert.match(
      (await messages("const r = row([], { slots: 1 }); dot({ in: r }); dot({ in: r });")).join(),
      /All 1 slots of "row-1" are taken/,
    );
  });
});

describe("the edges of a box that moves", () => {
  it("go straight on the way and get a new route, which later messages take", async () => {
    const { recording, found } = await onDiagram(
      `step("One.", () => { swap("b", "c"); send("a->b", "x", { id: "m" }); });
       step("Two.", () => pulse("a"));`,
    );
    assert.deepEqual(found, []);
    const run = recording?.runs[0];
    assert.ok(recording && run);
    const step = recording.steps[run.steps[0] ?? ""];
    assert.ok(step);
    const drawn = (moment: ConstructorParameters<typeof StagePicture>[1]) => {
      const picture = new StagePicture(recording, moment);
      return ["a->b", "b->c", "a->c"].map((id) => [picture.edge(id), picture.part(id)]);
    };
    const [start, end] = [stateAfter(recording, run, 0), stateAfter(recording, run, 1)];
    assert.notDeepEqual(drawn(end), drawn(start));
    assert.deepEqual(drawn(momentsAt(start, step, step.duration)), drawn(end));
    // The message ends at the box, where that is now.
    const center = centersAfter(recording, 1);
    const [message = [], box = []] = [center("m"), center("b")];
    const distance = Math.hypot(...message.map((value, i) => value - (box[i] ?? 0)));
    assert.ok(distance < 90, `the message is ${distance} from the box`);
  });

  it("end at the border of a group, also after the other end moved", async () => {
    const json = JSON.stringify({
      nodes: { a: "Alpha", g: { group: ["b", "c"], title: "Group" }, b: "Beta", c: "Gamma" },
      grid: ["a g"],
      gap: 160,
      edges: ["a -> g"],
    });
    const { recording, found } = await onDiagram(
      'step("One.", () => { move("a", { dy: 60 }); }); step("Two.", () => { send("a->g", "x"); });',
      json,
    );
    assert.deepEqual(found, []);
    const run = recording?.runs[0];
    assert.ok(recording && run);
    const ends = [0, 1].map((count) => {
      const line = new StagePicture(recording, stateAfter(recording, run, count)).edge("a->g");
      return line?.d.match(/-?[\d.]+/g)?.slice(-2) ?? [];
    });
    assert.equal(ends[0]?.length, 2);
    assert.equal(ends[0]?.[0], ends[1]?.[0]);
    assert.notEqual(ends[0]?.[1], ends[1]?.[1]);
  });
});

describe("code, notes, and pointers", () => {
  it("place a note where nothing is, now or later", async () => {
    const { recording, found } = await onDiagram(
      `note("b", "Mind this one", { id: "n" });
       step("1", () => { box("Late", { rightOf: "b", size: [160, 60] }); });
       step("2", () => box("Later", { above: "b", size: [120, 60] }));`,
    );
    assert.ok(recording);
    // The checks find no overlap after either step.
    assert.deepEqual(found, []);
    const [x, y] = centersAfter(recording, 0)("n");
    const alone = await onDiagram('note("b", "Mind this one", { id: "n" });');
    assert.ok(alone.recording);
    assert.notDeepEqual([x, y], centersAfter(alone.recording, 0)("n"));
  });

  it("have pointers at one thing side by side, which follow it", async () => {
    const recording = await recorded(
      `pointer("lo", "a", { id: "lo" }); pointer("hi", "b", { id: "hi" });
       step("1", () => move("hi", "a"));
       step("2", () => move("a", { dy: 50 }));
       step("3", () => move("lo", "b"));`,
    );
    const at = (count: number) => {
      const center = centersAfter(recording, count);
      const [[a = 0], [lo = 0, loY = 0], [hi = 0, hiY = 0]] = [
        center("a"),
        center("lo"),
        center("hi"),
      ];
      return { lo: lo - a, hi: hi - a, loY, hiY };
    };
    const [one, two, three] = [at(1), at(2), at(3)];
    assert.ok(one.lo < 0 && one.hi > 0 && one.loY === one.hiY);
    assert.deepEqual(two, { ...one, loY: one.loY + 50, hiY: one.hiY + 50 });
    assert.equal(three.hi, 0);
  });

  it("follow what they are about in a container, where an index stays when two swap", async () => {
    const recording = await recorded(
      `const cells = ["1", "2", "3"].map((n) => box(n, { id: n, size: [40, 40] }));
       const list = row(cells, { below: "a", gap: 90 });
       note("3", "The last", { id: "n", side: "above" }); pointer("i", "3", { id: "i" }); pointer("j", "3", { id: "j" });
       step("1", () => { take(list, 0); hide("1"); });
       step("2", () => swap("2", "3"));
       step("3", () => hide("j"));`,
    );
    const from = (count: number) => {
      const center = centersAfter(recording, count);
      const x = (id: string) => center(id)[0] ?? 0;
      return {
        note: x("n") - x("3"),
        i: x("i") - x("3"),
        j: x("j") - x("3"),
        other: x("i") - x("2"),
      };
    };
    const [zero, one, two, three] = [from(0), from(1), from(2), from(3)];
    assert.deepEqual([one.note, one.i, one.j], [zero.note, zero.i, zero.j]);
    // The note goes with its box, and the pointers are at the box that is now last.
    assert.deepEqual([two.note, two.other], [zero.note, zero.i]);
    // The one that is left goes to the middle.
    assert.ok(Math.abs(three.other) <= 1);
  });

  it("keep the shape of the figure in a zoom, and stay in it", async () => {
    const recording = await recorded(
      'box("C", { at: [300, 500] }); step("1", () => zoom("a")); step("2", () => zoom("a b")); step("3", () => zoom());',
    );
    const [run] = recording.runs;
    assert.ok(run);
    const { left, top, width, height } = recording;
    for (const count of [1, 2, 3]) {
      const [x, y, w, h] = stateAfter(recording, run, count).looks.get("")?.view ?? [0, 0, 0, 0];
      assert.ok(Math.abs(w / h - width / height) < 0.01);
      assert.ok(
        x >= left && y >= top && x + w <= left + width + 0.02 && y + h <= top + height + 0.02,
      );
      if (count === 1) assert.equal(w, width / 2.5);
      if (count === 3) assert.deepEqual([x, y, w, h], [left, top, width, height]);
    }
  });

  it("keep the frame of a line that is in focus with something else", async () => {
    const { steps, runs } = await recorded(
      'code("one\\ntwo", { id: "walk" }); step("One.", () => focus(["walk:1", "a"]));',
    );
    const changes = steps[runs[0]?.steps[0] ?? ""]?.changes ?? [];
    const [dim] = changes.flatMap((change) => ("dim" in change ? [change.dim] : []));
    assert.deepEqual(dim?.toSorted(), ["b", "walk:2"]);
  });

  it("show code in bold and italic", async () => {
    const js = 'code("**bold** and *italic*", { lang: "md" });';
    const { animation } = await compileFigure({ source: { js }, diagnostics: [] }, stepTextTree);
    assert.ok(animation);
    const { stage } = animation.playable as Playable;
    assert.match(stage, /<tspan [^>]*font-weight="600">\**bold/);
    assert.match(stage, /<tspan [^>]*font-style="italic">\**italic/);
  });

  it("color the code on the server, and never take its text as markup", async () => {
    const js = 'code("const a = \'<b>\' + 1;", { lang: "ts" });';
    const { animation } = await compileFigure({ source: { js }, diagnostics: [] }, stepTextTree);
    assert.ok(animation);
    const { stage } = animation.playable as Playable;
    assert.match(stage, /<tspan class="word-keyword">const<\/tspan>/);
    assert.match(stage, /&lt;b&gt;/);
    assert.doesNotMatch(stage, /<b>/);
  });
});

describe("a line of code by its text", () => {
  const CODE = `code("if (x) return 1;\\np->n = a  + 1;\\nreturn 2;", { id: "walk" });`;
  const focused = async (targets: string) => {
    const recording = await recorded(`${CODE} step("1", () => focus(${targets}));`);
    const [change] = recording.steps[recording.runs[0]?.steps[0] ?? ""]?.changes ?? [];
    return change?.ids;
  };

  it("is one target, spaces and arrows included, beside ids and numbers", async () => {
    assert.deepEqual(await focused('"walk:return 1"'), ["walk:1"]);
    assert.deepEqual(await focused('"walk:p->n = a + 1"'), ["walk:2"]);
    assert.deepEqual(await focused('["walk:return 2", "walk:1"]'), ["walk:3", "walk:1"]);
    assert.deepEqual(await focused('"walk:1 walk:2-3"'), ["walk:1", "walk:2", "walk:3"]);
  });

  it("fails for no line and for several, and lists them", async () => {
    assert.match(
      (await messages(`${CODE} focus("walk:nope");`))[0] ?? "",
      /No line of "walk" has the text "nope"\. Its lines: 1 "if \(x\) return 1;", 2 .*, 3 "return 2;"/,
    );
    assert.match(
      (await messages(`${CODE} focus("walk:return");`))[0] ?? "",
      /2 lines of "walk" have the text "return": 1 "if \(x\) return 1;", 3 "return 2;"\./,
    );
  });
});

describe("the pictures", () => {
  const cases: [what: string, script: string, expected: RegExp | undefined][] = [
    [
      "things without a place",
      'box("One"); box("Two"); box("Three");',
      /"box-1" \("One"\), "box-2" \("Two"\) and "box-3" \("Three"\) lie on each other at the start\. None of them was given a place.*`below: "box-1"` for "box-2"/,
    ],
    [
      "a box that shrinks with its label",
      'box("Some words", { id: "s", below: "a" }); step("1", () => animate("s", { scale: 0.5 }));',
      undefined,
    ],
    ["a thing on another", 'token("x", { on: "a" });', undefined],
    [
      "two things on another",
      'token("x", { on: "a" }); token("y", { on: "a" });',
      /"token-2" \("y"\) overlaps "token-1"/,
    ],
    [
      "a label of the diagram",
      'token("x", { at: center("a") });',
      /overlaps the label of "a" at the start\. Place "token-1" with `below: "a"`/,
    ],
    [
      "an old message",
      `step("1", () => send("a->b", "one", { keep: true })); step("2", () => send("a->b", "two"));
       step("3", () => pulse("a"));`,
      /"token-2" \("two"\) overlaps "token-1" \("one"\) after step 2\. Call `hide\("token-1"\)`/,
    ],
    [
      "a text that is too long",
      'box("A long text that cannot fit", { below: "c", size: [60, 30] });',
      /does not fit in its 60 by 30 units at the start\. Give it `size: \[\d+, 40\]`/,
    ],
    [
      "a later text that wraps in a given size",
      'box("fixed", { id: "f", below: "c", size: [70, 38] }); step("1", () => set("f", "two words"));',
      /The text of "f" does not fit in its 70 by 38 units after step 1\./,
    ],
    [
      "a label that gets too small",
      'step("1", () => set("a", "A very long text that will not fit in here"));',
      /too small to read after step 1\. Give the node "a" `"width": \d+` in the JSON/,
    ],
    [
      "a change that the zoom leaves out",
      'step("1", () => zoom("a")); step("2", () => pulse("c"));',
      /"c" changes where the zoom does not show it after step 2\. Name it in `zoom\(\)`/,
    ],
    [
      "a pointer over something",
      'pointer("a label that is much too long", "a", { side: "right" });',
      /"pointer-1" \("a label that is much too long"\) overlaps "b" at the start\. Give "pointer-1" another `side`/,
    ],
    [
      "a line through the label of a brace",
      'brace("a", "a label", { side: "below" }); connect("a", [100, 400], { id: "l" });',
      /The line "l" runs through the text of "brace-1" \("a label"\) at the start\. Give "brace-1" another `side`/,
    ],
    [
      "a line behind a box, and a label on its own line",
      `connect("a", "c", { id: "l", label: "own", bend: 60 }); box("Mid", { on: "l", along: 0.25, size: [50, 24] });`,
      undefined,
    ],
    [
      "a name that the text still uses",
      'step("One.", () => set("a", "paid")); step("Now alpha is done.", () => pulse("a"));',
      /The text says "alpha", but "a" shows "paid" in place of its name "Alpha" after step 2\. Keep the name/,
    ],
    [
      "a name that is still there",
      `step("Alpha and Beta.", () => { set("a", "Alpha: paid"); set("b", "paid"); note("b", "Beta"); });`,
      undefined,
    ],
    [
      "a choice",
      `const on = option("Mode", ["Off", "On"]) === "On";
       step("1", () => { if (on) box("N", { at: center("a") }); });`,
      /after step 1, with "Mode" set to "On"\./,
    ],
  ];
  for (const [what, script, expected] of cases)
    it(`are checked for ${what}`, async () => {
      const { recording, found } = await onDiagram(script);
      assert.ok(recording);
      if (!expected) return assert.deepEqual(found, []);
      assert.equal(found.length, 1, found.join("\n"));
      assert.match(found[0] as string, /^warning: /);
      assert.match(found[0] as string, expected);
    });
});

it("makes room for every text that a label gets", async () => {
  // The later text is wider by less than a unit or two, which once made it wrap in a note of one line.
  const [first, later] = ["Window: 1–3", "Window: 3–5"];
  for (const add of [
    `note("a", "${first}", { id: "x", side: "above" })`,
    `box("${first}", { id: "x", below: "a" })`,
    `brace("a", "${first}", { id: "x", side: "below" })`,
    `pointer("${first}", "a", { id: "x" })`,
  ]) {
    const recording = await recorded(`${add}; step("1", () => set("x", "${later}"));`);
    const changes = Object.values(recording.steps).flatMap(({ changes }) => changes);
    const labels = changes.flatMap((change) => ("label" in change ? [change.label] : []));
    assert.deepEqual(labels, [later], add);
  }
});

it("a new label of a node leaves room for the icon and the outline", async () => {
  // Each text would fit a plain box of this width.
  const nodes = {
    i: { box: "Icon", icon: "monitor" },
    q: { queue: "Queue" },
    d: { decision: "OK?" },
  };
  const { found } = await onDiagram(
    'step("1", () => set({ i: "Icon: waiting now", q: "Queue: waiting now", d: "Valid? waiting now" }));',
    JSON.stringify({ nodes, grid: ["i q d"] }),
  );
  assert.deepEqual(
    found.map(
      (message) => /too small to read after step 1\. Give the node "(.)"/.exec(message)?.[1],
    ),
    ["i", "q", "d"],
  );
});

it("a node without room for a new label gives the warning", async () => {
  const { recording, found } = await onDiagram(
    'step("1", () => set("q", "waiting now"));',
    JSON.stringify({ nodes: { q: { queue: "Q", width: 30 } }, grid: ["q"] }),
  );
  assert.ok(recording);
  assert.match(found.join("\n"), /too small to read after step 1\. Give the node "q"/);
});

it("the validator refuses what a player could not trust", async () => {
  const good = await recorded('step("One.", () => tone("a", "error"));');
  assert.equal(recordingProblem(good), undefined);
  const broken = (from: string, to: string) =>
    recordingProblem(JSON.parse(JSON.stringify(good).replace(from, to)));
  assert.match(broken('"ids":["a"]', '"ids":["zz"]') ?? "", /names "zz", which is not there/);
  assert.match(broken('"tone":"error"', '"tone":"url(x)"') ?? "", /is not one of/);
  const zoomed = JSON.stringify(await recorded('step("One.", () => zoom("a"));'));
  const flat = zoomed.replace(/"view":\[([^,]*),([^,]*),[^,]*,/, '"view":[$1,$2,0,');
  assert.match(recordingProblem(JSON.parse(flat)) ?? "", /shows nothing/);
  assert.match(
    recordingProblem(JSON.parse(zoomed.replace('"ids":[""]', '"ids":["a"]'))) ?? "",
    /ids/,
  );
  assert.match(broken('"kind":"box"', '"kind":"box","html":"<b>"') ?? "", /html/);
});

it("a document check names the line of a wrong id in the script", async () => {
  writeFileSync(
    path.join(dir, "wrong.mdx"),
    `<Diagram id="d">\n\n\`\`\`json\n{"nodes": {"a": "A", "b": "B"}, "grid": ["a b"], "edges": ["a -> b"]}\n\`\`\`\n\n\`\`\`js\nstep("One.", () => {\n  send("a->c", "x");\n});\n\`\`\`\n\n</Diagram>\n`,
  );
  const { diagnostics } = await checkDocument(
    { sessionId: "s1", provider: new LocalFileProvider(dir) },
    "wrong.mdx",
  );
  assert.deepEqual(
    diagnostics.map(({ code, message }) => [code, message]),
    [
      [
        "ANIMATION_SCRIPT",
        'Line 2 of the script: Nothing on the stage has the id "c". Ids: a->b, a, b.',
      ],
    ],
  );
});
