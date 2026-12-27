# Evals

An eval measures something that a normal test cannot, because the result differs each time or has no single right answer. Each has its own folder here.

| Eval | Question | A bad result means | Costs money |
|---|---|---|---|
| [layout](layout/README.mdx) | Does our diagram compiler place shapes and route lines well? | Fix the compiler | Only with `--judge` |
| [diagram](diagram/README.mdx) | Can a cheap model write a diagram from our guide? | Fix the guide or a message of the compiler | Yes |
| [animation](animation/README.mdx) | Can a cheap model write an animation from our guides? | Fix a guide or a message of the check | Yes |
| [team-chat](team-chat/README.mdx) | Do agents work together well in a team chat? | Fix the prompts for team chat | Yes |

## Run an eval

```sh
pnpm eval                          # lists the evals
pnpm eval layout                   # runs one
pnpm eval layout --help            # lists its switches
pnpm eval diagram --dry-run        # says what it would send, and calls no model
```

The result is in `.cache/evals/<name>/<time>/`. Read `report.mdx` first. `summary.json` has the same numbers for a script.

`.cache/` is not in Git, so results stay on the computer that made them. What must last, such as a decision on a finding, goes into the folder of the eval.

## Files

```
evals/
  run.ts            the command: finds the evals, reads the switches and the cases
  lib/              what several evals use
    define-eval.ts    what an eval is, for TypeScript
    options.ts        the shared switches and their defaults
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

## Switches

A switch means the same in each eval that has it.

| Switch | Default | Meaning |
|---|---|---|
| `--only` | All | Names of cases, with commas between them |
| `--dry-run` | Off | Calls no model |
| `--concurrency` | `6` | How many cases run at a time |
| `--models` | `haiku` | The models that write, with commas between them |
| `--effort` | `low` | How hard they think |
| `--runs` | `3` | How often each model writes each case |
| `--max-feedback-rounds` | `3` | How often it may fix its figure |
| `--replay` | None | The folder of an earlier run, to check its figures again |
| `--judge` | None | The model that judges. Without it, only code measures |
| `--judge-effort` | `medium` | How hard it thinks |

- **The cheapest model writes.** If the guide is clear enough for it, a better model should manage too. It makes more mistakes, so a change to the guide shows sooner.
- **The judge is Sonnet or better.** Before you trust a judge, let it find faults that you know.
- **Code measures what it can.** It is free, gives the same answer each time, and names the exact place. A judge is for what code cannot tell.

## Add a case

Put a file into `cases/` of the eval. Its name is the name of the case, and the next run includes it. The README of the eval says what the file holds.

## Add an eval

1. Make a folder with a `README.mdx`. The `summary` in its frontmatter is what `pnpm eval` shows, as one question.
2. Put at least one file into `cases/`.
3. Write `eval.ts`. Take the shared switches from `lib/options.ts`, and end with `folder.finish`:

   ```ts
   /** What it measures, and how. */
   import { defineEval } from "../lib/define-eval.ts";
   import { commonOptions } from "../lib/options.ts";

   export default defineEval({
     options: { ...commonOptions },
     async run({ values, cases, folder }) {
       const results = cases.map(({ id, text }) => ({ id, length: text.length }));
       if (values["dry-run"]) return;
       folder.finish("# My eval\n\nThe report.", { results });
     },
   });
   ```

4. Add a row to the table at the top.

Evals do not import from each other. What two of them need goes into `lib/`.
