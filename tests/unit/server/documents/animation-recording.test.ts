/** Unit tests for running animation scripts in the sandbox and recording what they do. */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { type Recording, recordingProblem, stateAfter } from "../../../../src/figure/recording.ts";
import { LocalFileProvider } from "../../../../src/server/base/local-file-provider.ts";
import {
  recordAnimation,
  type ScriptBudget,
  scriptBudget,
} from "../../../../src/server/documents/animation-recording.ts";
import { checkDocument } from "../../../../src/server/documents/document-check.ts";

const EXAMPLES = "docs/animations";
const dir = mkdtempSync(path.join(os.tmpdir(), "botdepot-animation-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const record = (script: string, budget: ScriptBudget = scriptBudget()) =>
  recordAnimation(script, ["lock"], undefined, undefined, budget);
/** The recording of a script on a stage with the boxes `a` and `b`. */
async function recorded(script: string): Promise<Recording> {
  const { recording, diagnostics } = await record(PARTIES + script);
  assert.deepEqual(diagnostics, []);
  assert.ok(recording);
  return recording;
}
const PARTIES = 'box("A", { id: "a", at: [100, 100] }); box("B", { id: "b", at: [500, 100] });\n';
const messages = async (script: string) =>
  (await record(script)).diagnostics.map(({ severity, message }) => `${severity}: ${message}`);

describe("the examples", () => {
  for (const file of readdirSync(EXAMPLES))
    it(`${file} records without a finding`, async () => {
      const { diagnostics } = await checkDocument(
        { sessionId: "s1", provider: new LocalFileProvider(process.cwd()) },
        `${EXAMPLES}/${file}`,
      );
      assert.deepEqual(
        diagnostics.map(({ code, message }) => `${code} ${message}`),
        // Its endless GSAP timelines have no replacement yet.
        file === "moving-parts.mdx"
          ? [
              "ANIMATION_NOT_CHECKED The script was not checked to its end: the check cannot run gsap.",
            ]
          : [],
      );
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
      "calls itself without end",
      "const f = () => f();\nf();",
      ["error: Line 1 of the script: A function calls itself without end."],
    ],
    [
      "passes a wrong argument",
      'box("A", { id: "a" });\nstep("One.", () => {\n  tone("a", "pink");\n});',
      /^error: Line 3 of the script: tone\(\) needs a color: .*, not "pink"\.$/,
    ],
    [
      "asks for a negative size",
      "circle({ size: -10 });",
      ["error: Line 1 of the script: circle() needs `size` to be a number from 0, not -10."],
    ],
    [
      "names a wrong option",
      'box("A", { colour: "error" });',
      /^warning: box\(\) has no option `colour`\. It takes /,
    ],
    [
      "uses what only a browser has",
      "document.title = 'x';",
      ["warning: The script was not checked to its end: the check cannot run document."],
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
      /its options have over 16 combinations/,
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
  it("leaves the scripts after it unchecked, and does not remember that", async () => {
    const script = `${PARTIES}// budget`;
    const { diagnostics } = await record(script, { spentMs: 3000 });
    assert.deepEqual(
      diagnostics.map(({ code, message }) => [code, message]),
      [
        [
          "ANIMATION_NOT_CHECKED",
          "The script was not checked to its end: the scripts of this document take too long.",
        ],
      ],
    );
    assert.ok((await record(script)).recording);
  });
});

describe("a recording", () => {
  it("has the times that `start` asks for", async () => {
    const { steps, runs } = await recorded(
      `step("One.", () => {
         hide("a", { duration: 1 });
         hide("b", { duration: 1, start: "<+0.25" });
         show("a", { duration: 1 });
         show("b", { duration: 1, start: "+=0.5" });
       });`,
    );
    const step = steps[runs[0]?.steps[0] ?? ""];
    assert.deepEqual(
      step?.changes.map(({ at }) => at),
      [0, 0.25, 1.25, 2.75],
    );
    assert.equal(step?.duration, 3.75);
  });

  it("gives the state after each step", async () => {
    const recording = await recorded(
      `step("One.", () => { send("a->b", "5", { id: "m" }); });
       step("Two.", () => { hide("m"); move("a", [200, 300]); set("b", "New"); tone("b", "error"); });`,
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

  it("has a run for each choice and keeps equal steps once", async () => {
    const { options, runs, steps } = await recorded(
      `const on = option("PKCE", ["Off", "On", "Off"]) === "On";
       step("Same.", () => pulse("a"));
       step(on ? "Safe." : "Stolen.", () => pulse("b"));`,
    );
    assert.deepEqual(options, [{ name: "PKCE", values: ["Off", "On", "Off"] }]);
    assert.deepEqual(
      runs.map(({ choices }) => choices),
      [[["PKCE", "Off"]], [["PKCE", "On"]]],
    );
    assert.equal(runs[0]?.steps[0], runs[1]?.steps[0]);
    // The first picture, the step they share, and one each.
    assert.equal(Object.keys(steps).length, 4);
  });
});

it("the validator refuses what a player could not trust", async () => {
  const good = await recorded('step("One.", () => tone("a", "error"));');
  assert.equal(recordingProblem(good), undefined);
  const broken = (from: string, to: string) =>
    recordingProblem(JSON.parse(JSON.stringify(good).replace(from, to)));
  assert.match(broken('"ids":["a"]', '"ids":["zz"]') ?? "", /names "zz", which is not there/);
  assert.match(broken('"tone":"error"', '"tone":"url(x)"') ?? "", /is not one of/);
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
