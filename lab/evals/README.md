# Evals

An eval measures something that a normal test cannot, because the result differs each time or has no single right answer. Each has its own folder here.

| Eval | Question | A bad result means | Costs money |
|---|---|---|---|
| [layout](layout/README.mdx) | Does our diagram compiler place shapes and route lines well? | Fix the compiler | Only with `judge` |
| [diagram-guide](diagram-guide/README.mdx) | Can a cheap model write a diagram from our guide? | Fix the guide or a message of the compiler | Yes |
| [animation-guides](animation-guides/README.mdx) | Can a cheap model write an animation from our guides? | Fix a guide or a message of the check | Yes |
| [team-chat](team-chat/README.mdx) | Do agents work together well in a team chat? | Fix the prompts for team chat | Yes |

## Run an eval

Each eval is a function. Run a script with `node <<'E'` from the project's root:

```js
import { layout } from "./lab/evals/layout/eval.ts";
await layout({ only: ["flow"] });
```

| Eval | Function |
|---|---|
| layout | `layout` |
| diagram | `diagramGuide` |
| animation | `animationGuides` |
| team-chat | `teamChat` |

It returns the folder with the result, `.cache/lab/evals/<name>/<time>/`. Read `report.mdx` first. `summary.json` has the same numbers for a script.

`.cache/` is not in Git, so results stay on the computer that made them. What must last, such as a decision on a finding, goes into the folder of the eval.

## Files

```
lab/evals/
  shared/            what several evals use
    define-eval.ts    what an eval is: finds the cases and checks the options
    options.ts        the shared options and their defaults
    run-folder.ts     saves the results
    ask-model.ts      asks a model, and gives its answer, tokens, and cost
    jobs.ts           runs cases side by side
    figures.ts        briefs, fix rounds, and saved figures, for evals in which models write
    diagram-defects.ts  counts the faults in the picture of a diagram
  <name>/           one eval
    README.mdx        what it measures, how to read it, decisions, limits
    eval.ts           runs it
    cases/            its inputs, one file each
    prompt.ts         what the model that writes is asked
    check.ts          what code measures
    judge.ts          what the judge is asked
    report.ts         the tables and the report
```

An eval has only the files that it needs.

## Options

An option means the same in each eval that has it.

| Option | Default | Meaning |
|---|---|---|
| `only` | All | A list of names of cases |
| `dryRun` | `false` | Calls no model |
| `concurrency` | `6` | How many cases run at a time |
| `models` | `["haiku"]` | A list of the models that write |
| `effort` | `low` | How hard they think |
| `runs` | `3` | How often each model writes each case |
| `maxFeedbackRounds` | `3` | How often it may fix its figure |
| `replay` | None | The folder of an earlier run, to check its figures again |
| `judge` | None | The model that judges. Without it, only code measures |
| `judgeEffort` | `medium` | How hard it thinks |

- **The cheapest model writes.** If the guide is clear enough for it, a better model should manage too. It makes more mistakes, so a change to the guide shows sooner.
- **The judge is Sonnet or better.** Before you trust a judge, let it find faults that you know.
- **Code measures what it can.** It is free, gives the same answer each time, and names the exact place. A judge is for what code cannot tell.

## Add a case

Put a file into `cases/` of the eval. Its name is the name of the case, and the next run includes it. The README of the eval says what the file holds.

## Add an eval

1. Make a folder with a `README.mdx`.
2. Put at least one file into `cases/`.
3. Write `eval.ts`. Take the shared options from `shared/options.ts`, and end with `folder.finish`:

   ```ts
   /** What it measures, and how. */
   import { defineEval } from "../shared/define-eval.ts";
   import { commonOptions } from "../shared/options.ts";

   export const myEval = defineEval(
     import.meta.dirname,
     { ...commonOptions },
     async ({ options, cases, folder }) => {
       const results = cases.map(({ id, text }) => ({ id, length: text.length }));
       if (options.dryRun) return;
       folder.finish("# My eval\n\nThe report.", { results });
     },
   );
   ```

4. Add a row to both tables at the top, and the function to `lab/SKILL.md`.

An eval that needs agents in sessions launches them with `Lab`, as `team-chat` does.

Evals do not import from each other. What two of them need goes into `shared/`.
