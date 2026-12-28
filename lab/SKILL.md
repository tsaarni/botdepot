---
name: lab
description: Try out the current code of BotDepot from a script - see or measure the web UI, play any moment of a turn with a mock agent, run real agents, draw diagrams, talk raw ACP, and measure quality with evals. Use it whenever you would otherwise guess how a change looks or behaves, or write a tool or a browser script of your own.
---

# Lab

The lab is a set of functions, without commands or switches. Write a short script and run it from the project's root:

```sh
node <<'E'
import { Lab } from "./lab/lab.ts";
await using lab = new Lab();

const session = await lab.launch("mock");
await session.turn("/diff");
const page = await lab.open(session);
await lab.screenshot(page, { path: "diff.png" });
E
```

- **`await using`** stops everything when the script ends or fails. It needs Node.js 24.
- **The code under test** is your working tree, on a server of its own. Nothing touches `pnpm dev` or the user's sessions.
- **Real agents cost money** and run commands as the user. Launch one only when the user asked for it, with a cheap model. The mock is free.
- **Pictures** go to `.cache/lab/`. Show the user the ones that matter.
- **At the end** the lab prints what went wrong in the pages, and the ID and cost of each real session. A script that fails also prints what the last page showed.

Use it to explore. What must stay true belongs in a test.

## Functions

| `lab.` | Does |
|---|---|
| `new Lab({ minutes, tools })` | `minutes` is the time limit, by default 5. `tools: "cli"` lets agents call BotDepot in their shell |
| `launch(agent, { name, model, effort, cwd, approve })` | Launches `"mock"`, `"claude"`, `"copilot"`, `"agy"`, `"pi"`, or `"kiro"`, and returns its session. `model` is a part of the name. `approve: true` allows everything it asks for. A real agent works in an empty folder without `cwd` |
| `open(session, artifact?)` | Opens a session, and an artifact in it that a reply links, and returns the Playwright page. Also takes an address or an HTML file |
| `look(what, styles?)` | Prints a page as text, the size and styles of an element, or each step of a reply or a session. Cheaper than a picture |
| `screenshot(page or locator, { path, colorSchemes, widths })` | One picture, also of several color schemes and widths |
| `quiet(...sessions)` | Waits until a team chat is done |
| `session(id)` | An ended session of an earlier script, from `.cache/lab/sessions/`, to read and open. The latest 20 are there |

| `session.` | Does |
|---|---|
| `turn(prompt)` | Sends a prompt, waits, and returns `{ text, items, stopped, seconds, cost }`. `stopped` is `done`, `permission`, `question`, `failed`, or why the turn ended early. The mock also takes a list of steps |
| `wait()` | Waits as `turn` does, after `send` or after you answered in the page |
| `send(prompt)` | Does not wait: a queued prompt, or a command such as `/invite` |
| `tool(name, input)` | Calls a BotDepot tool as the agent does |
| `id`, `name`, `status`, `items`, `artifacts`, `cost`, `data` | What the web UI knows now. `data` has the rest |

| Function | From | Does |
|---|---|---|
| `diagram(source, { path, theme, step, choose })` | `lab/diagram.ts` | Compiles a diagram, prints the findings, and draws it. The source is an object, a JSON file, or `file.mdx#id` |
| `gallery()` | `lab/gallery.ts` | Builds the component gallery: the web UI's components with their stories. Returns the path of one HTML file, to open or submit |
| `mockup(file)` | `lab/gallery.ts` | Checks the types of a `.tsx` file and builds a mockup from it. Returns the path of one HTML file, to open or submit |
| `acp(command, { config, permission, echoMcp, … })` | `lab/acp.ts` | Talks to an agent over raw ACP. See `docs/acp-probing.md` |
| `save(file, data)` | `lab/save.ts` | Saves something you made in `.cache/lab/`, and returns its path, such as for the tool `submit_file` |
| `layout`, `diagramGuide`, `animationGuides`, `teamChat` | `lab/evals/<layout, diagram-guide, …>/eval.ts` | Measure quality over many cases. See `lab/evals/README.md` |

The doc comments in these files say the rest. The mock's commands and steps are in `tests/mock-agent/turn-plans.ts`.

## Examples

Combine them freely. Each goes below the first two lines of the script above.

**A view in every form.** Take one before your change and one after it, each with its own `path`.

```js
const session = await lab.launch("mock");
await session.turn("/diff");
const page = await lab.open(session);
await lab.look(page.getByRole("combobox", { name: "Prompt" }), ["color", "font-size"]);
await lab.screenshot(page, { path: "before.png", colorSchemes: ["light", "dark"], widths: [1280, 390] });
```

**A moment that is hard to catch:** half a reply, then a permission request that you answer in the page.

```js
const session = await lab.launch("mock");
const page = await lab.open(session);
await session.turn([{ type: "message", text: "Half a reply" }, { type: "await-steer" }]);
await lab.screenshot(page, { path: "half.png" });
await page.getByRole("button", { name: "Stop" }).click();
await session.wait();

await session.turn([{ type: "permission", title: "Run it", command: "ls" }, { type: "message", text: "It ran" }]);
await lab.look(page);
await page.getByRole("button", { name: /allow/i }).first().click();
await lab.look(await session.wait());
```

**A plan in progress,** held for as long as you look. The plan bar shows only while the composer is open.

```js
const session = await lab.launch("mock");
const page = await lab.open(session);
await session.turn([{ type: "plan", entries: ["Read", "Write", "Test"], stopAt: 1 }, { type: "await-steer" }]);
await page.getByRole("combobox", { name: "Prompt" }).click();
await lab.screenshot(page, { path: "plan.png" });
```

**The server alone.** No browser starts.

```js
const session = await lab.launch("mock");
const source = '```json\n{"nodes": {"a": "A", "b": "B"}, "edges": ["a -> b"]}\n```';
console.log(await session.tool("submit_diagram", { id: "flow", source }));
console.log(session.artifacts.map(({ id, rev, diagnostics }) => ({ id, rev, diagnostics })));
```

**Does a guide work?** A cheap model gets a task. See whether it reads the guide, then use what it made.

```js
const session = await lab.launch("claude", { model: "haiku", approve: true });
await lab.look(await session.turn("Make me an HTML page with a slider that shows how a queue grows near full load, and show it in your reply."));
const made = session.artifacts.findLast(({ kind }) => kind === "html");
if (!made) throw new Error("It submitted no page");
const page = await lab.open(session, made.id);
await page.frameLocator("iframe").locator("input[type=range]").first().fill("95");
await lab.screenshot(page, { path: "queue.png" });
```

**Agents side by side,** with time and cost.

```js
const prompt = "Which BotDepot tool draws a diagram? Answer with its name only.";
const answers = ["haiku", "sonnet"].map(async (model) => {
  const session = await lab.launch("claude", { model, name: model });
  const { text, seconds, cost } = await session.turn(prompt);
  return { model, text, seconds, cost: cost?.amount };
});
console.table(await Promise.all(answers));
```

**How often does it happen?** One answer proves little. Repeat it in fresh sessions and count.

```js
const runs = Array.from({ length: 5 }, async () => {
  const session = await lab.launch("claude", { model: "haiku", approve: true });
  await session.turn("Show me why queues explode near full load, so that I can try it myself.");
  return session.artifacts.map(({ kind }) => kind).join(", ") || "nothing";
});
console.log(await Promise.all(runs));
```

**A team chat.**

```js
const coder = await lab.launch("claude", { model: "haiku", name: "coder", approve: true });
const reviewer = await lab.launch("claude", { model: "haiku", name: "reviewer", approve: true });
await coder.send("/invite @reviewer");
await coder.send("Ask @reviewer for one risk of storing sessions as JSON lines, and tell me what they say.");
await lab.quiet(coder, reviewer);
await lab.look(coder);
```

**A session again, for free,** after a mistake in the script, or to look at something else in it. The earlier script printed the ID.

```js
const session = await lab.session("fde93a6c");
await lab.look(session);
await lab.screenshot(await lab.open(session), { path: "again.png" });
```

**A diagram,** without a server. Import `diagram` from `./lab/diagram.ts`.

```js
await diagram({ nodes: { a: "Browser", b: "Server" }, edges: ["a -> b: prompt"] }, { path: "flow.png", theme: "dark" });
await diagram("docs/diagram-tour.mdx#refund", { path: "refund.png" });
```

**The component gallery.** Import `gallery` from `./lab/gallery.ts`. Opening it prints which stories fail.

```js
const page = await lab.open(await gallery());
await page.getByRole("textbox", { name: "Find a component" }).fill("button");
await lab.screenshot(page, { path: "buttons.png", colorSchemes: ["light", "dark"] });
```

**A mockup** of something new, in the app's look. Find components in `src/web/ui/` and `src/web/views/`, and see how to use them in `lab/gallery/stories/`. Write new code only for the new part. The app's store holds sample sessions from `lab/gallery/sample-session.ts`, so components that read it work too.

```tsx
/** `.cache/lab/mockups/compact-button.tsx`: offers to compact a full context. */
import * as stylex from "@stylexjs/stylex";
import { space } from "../../../src/web/base/style/theme.stylex.ts";
import { Button } from "../../../src/web/ui/button.tsx";
import { Meter } from "../../../src/web/ui/meter.tsx";

export default function CompactButton() {
  return (
    <div {...stylex.props(s.box)}>
      <Meter value={0.8} tone="warning" />
      <Button variant="primary">Compact now</Button>
    </div>
  );
}

const s = stylex.create({ box: { display: "grid", gap: space.md, padding: space.lg } });
```

Import `mockup` from `./lab/gallery.ts`. Submit the file it returns to show the user a page to try.

```js
const file = await mockup(".cache/lab/mockups/compact-button.tsx");
await lab.screenshot(await lab.open(file), { path: "compact-button.png", colorSchemes: ["light", "dark"] });
```

**A change to what the app already has.** Edit the real code, and build the whole app as a mockup, from a file with one line. It answers clicks from the sample sessions, but has no files or settings to load. For those, and for a turn in progress, use the mock agent.

```tsx
export { App as default } from "../../../src/web/app/app.tsx";
```

**The raw protocol.** Import `acp` from `./lab/acp.ts`. It takes the command of any agent, also over `ssh`.

```js
await using agent = await acp(["node", `${process.cwd()}/tests/mock-agent/mock-agent.ts`]);
await agent.prompt("/tools 2");
console.log(agent.log.filter(({ dir }) => dir === "<-").length, "messages from the agent");
```

## Add to it

When something is missing, add a function, with a doc comment and a row above. Write no command line tool: a script can combine functions, and there are no switches to learn.

| Place | Holds |
|---|---|
| `lab/*.ts` | What scripts import |
| `lab/live/`, `lab/acp/` | What is behind `lab.ts` and `acp.ts` |
| `lab/gallery/` | The page of `gallery`, and in `stories/` its stories: a component in some of its states, with sample data. Names and descriptions come from the components' files |
| `lab/evals/<name>/` | One eval, a function with the same name. `shared/` is what several use |
| `tests/harness/` | What the browser tests need too: the test server, the login, and attaching the mock |
| `tests/mock-agent/` | The mock agent itself |

Imports go one way: `evals/` and `gallery.ts`, `lab.ts`, `live/`, `tests/harness/`. Nothing in `tests/` imports from the lab.
