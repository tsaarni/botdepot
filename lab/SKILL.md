---
name: lab
description: Try BotDepot's current code from one script. Make UI mockups, see or measure the web UI, play any moment of a turn with a mock agent, run real agents, draw diagrams, talk raw ACP, run evals. Use it instead of guessing how something looks or behaves, or writing your own tool or browser script.
---

Run from the project's root. This tests your working tree on its own server and stops everything at the end:

```sh
node <<'E'
import { Lab } from "./lab/lab.ts";
await using lab = new Lab(); // { minutes: 5 }
const session = await lab.launch("mock");
await session.turn("/diff");
const page = await lab.open(session); // a Playwright page, 1280×800, light
await page.getByRole("link").first().click();
await lab.look(page);
E
```

- Do all of it in one script: build, click through, check, take pictures. A failed script prints what the page showed.
- Check with `lab.look` or Playwright, which cost few tokens. Take one picture at the end, of the part that matters. Add `colorSchemes` and `widths` only when they matter.
- Real agents cost money: only when the user asked, with a cheap model.
- Output goes to `.cache/lab/`. Submit what the user should see.

## API

```ts
lab.launch("mock" | "claude" | "copilot" | "agy" | "pi" | "kiro", { name, model, effort, cwd, approve }) // approve: true allows all
lab.open(session | url | htmlFile, artifactId?)
lab.look(page | session | reply)       // prints it as text
lab.look(locator, ["color"])           // prints size, place, and styles
lab.screenshot(page | locator, { path: "a.png", colorSchemes: ["light", "dark"], widths: [1280, 390] })
lab.session(id)                        // an ended real session of an earlier script, free
lab.quiet(...sessions)                 // waits for a team chat to end

session.turn(prompt)                   // waits: { text, items, stopped, seconds, cost }
session.send(prompt); session.wait()   // the same in two parts: to queue, or to answer in the page between
session.tool("submit_diagram", input)  // calls a BotDepot tool as the agent does
session.id .name .status .items .artifacts .cost .data

import { mockup, gallery } from "./lab/gallery.ts"; // each returns an HTML file for lab.open and submit_file
import { diagram } from "./lab/diagram.ts";         // diagram(object | "a.json" | "a.mdx#id", { path, theme, step })
import { acp } from "./lab/acp.ts";                 // raw protocol: read docs/acp-probing.md
import { speed } from "./lab/speed.ts";             // speed("23fd1a60", { against: "main" }): switching to a copy of a stored session, updates, and hovering, in a release build
import { save } from "./lab/save.ts";               // save(file, data) in .cache/lab/
```

Evals: read `lab/evals/README.md`.

## Mock agent

`turn` takes a command: `/diff`, `/tools 3`, `/markdown`, `/steps`, `/long 9`, `/plan 3`, `/permission`, `/elicit`, `/usage 80`, `/compaction`, `/error`, `/crash`. Or steps, to stop at any moment. `await-steer` holds the turn there:

```js
await session.turn([
  { type: "thought", text: "Hm" },
  { type: "message", text: "See [app.tsx](src/web/app/app.tsx#L42-L50)." },
  { type: "plan", entries: ["Read", "Write"], stopAt: 1 },
  { type: "await-steer" },
]);
```

More steps: `MockStep` in `tests/mock-agent/turn-plans.ts`. It works in this project, so links open real files.

## Mockups

Never edit `src/` for a mockup, and never rebuild or cover what the app has. Show the real `App`, and change copies: a file in `<mockup>/src/…` replaces the same file of the app, or adds a new one. Keep its imports as they are.

```sh
m=.cache/lab/mockups/files-button; f=src/web/features/sessions/session-header.tsx
mkdir -p $m && rsync -R $f $m/
echo 'export { App as default } from "../../../src/web/app/app.tsx";' > $m.tsx
perl -0pi -e 's|(\{session && <StepsButton />\})|{session && <IconButton icon="file" label="Files" />}\n        $1|' $m/$f
node <<'E'
import { Lab } from "./lab/lab.ts";
import { mockup } from "./lab/gallery.ts";
await using lab = new Lab();
const page = await lab.open(await mockup(".cache/lab/mockups/files-button.tsx"));
await page.getByRole("button", { name: "Files" }).click();
await lab.screenshot(page.locator(".masthead"), { path: "files-button.png" });
E
```

- For a control that is not in the app yet, export your own component from `<mockup>.tsx` instead of `App`.
- Before you write UI, read once, instead of the components' sources:
  ```sh
  cat lab/gallery/stories/ui.tsx   # how to use every control; views.tsx has the shared views
  sed -n '/^const appIcons/,/^}/p' src/web/ui/app-icon.tsx | grep -o '^  [a-zA-Z]*' | xargs
  sed -n '/^export const fontSize/,$p' src/web/base/style/theme.stylex.ts | grep -v '\*'
  ```
  `mockup` checks types, so try a prop rather than look it up. For StyleX rules, see "Web UI" in `AGENTS.md`.
- Sample data: `lab/gallery/sample-session.ts` has the sessions, `samples.ts` the replies and files. The workspace has `src/web/ui/button.tsx`, `src/web/ui/switch.tsx`, `docs/team-menu.mdx`, and `package.json`, but no Git history, settings, or running turn: use the mock agent for those.
- To open a file, click a link of the reply, and wait for its text, which loads after the click:
  ```js
  await page.getByRole("link", { name: "the app's button" }).click(); // button.tsx; "team-menu.mdx" is a document
  await page.locator(".file-drawer").getByText("export function Button").waitFor();
  ```
- Say in your reply what the mockup leaves out.

## Extend

Missing something? Add a function to `lab/*.ts` with a doc comment and a line above, never a command. What must stay true belongs in a test. `tests/` never imports from `lab/`.
