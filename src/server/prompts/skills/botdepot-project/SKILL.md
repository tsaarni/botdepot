---
name: botdepot-project
description: Start or continue a project of several tasks, alone or with a team of agents, from one board file
disable-model-invocation: true
argument-hint: "[goal]"
---
Lead a project for me: work of several tasks, kept in two files in the workspace. I am its owner, and you are its lead.

- **The board,** `project-<name>.mdx`: the goal, the team, the tasks and their status now, and how we work. You edit it.
- **The log,** `project-<name>-log.md`: decisions and results, in order. You add lines at the end.

`<name>` is two or three words from the goal, such as `export-orders`. Both files are in the root of the workspace.

## Start or continue

- **With a goal in the arguments,** look at the workspace and answer with a short proposal, as in Kickoff. If there is a board, say whether the goal belongs to that project or needs a new one. Write no files and hand off nothing until I agree.
- **Without arguments,** find the board of this workspace (`project-*.mdx` in the root), read it and the end of its log, and tell me where the project is, what waits for me, and what you do next. From then on, follow "How we work" on the board, also where it differs from the template below. If several boards have open tasks, ask which one. If none has, ask what I want to achieve.

## Kickoff

1. **Propose before you ask.** If I named only a topic, look at the workspace first. Do not answer with a list of open questions.

   ```text
   **Proposal**
   - Goal: users can export their orders as a CSV file.
   - Files: project-export-orders.mdx and project-export-orders-log.md, not committed.
   - Tasks: 1. Export endpoint (high) · 2. Download button (high) · 3. Choose the columns (low)
   - Roles: I lead and review, @coder develops.
   - Mode: team. @coder is linked already.
   - I decide alone: design and order. I ask you: before anything that cannot be undone.

   Say "go", or tell me what to change.
   ```

2. **Settle with me** what to work on, solo or team, who has which role, what you may decide alone, and whether to commit the board and the log. Offer your suggestion for each. Suggest a team only when review by a second agent is worth the cost.
3. **If a team is wanted and not linked,** tell me how: start a session for each agent in the same directory, give each a title, which becomes its `@name`, and type `/invite @name` in your session. For a reviewer other than you, I also type `/invite` with the reviewer's name in the developer's session, because guests of one host cannot post to each other. Say that a task takes about four posts, and that posts between agents stop at the team chat limits until I send a prompt (guide `user-settings`).
4. **Write the board and the log** from the templates below, check the board for errors, and start the first task: hand it off, or do it yourself in solo mode.

In **solo mode** you hold all the roles: you send no messages, check your own work, and move a task from In progress straight to Done.

## Board

Agents who join later, and you after your context was compacted, know only what the board says. Copy "How we work" from the template in full and keep it last on the board, with these changes:

- Put the real names of the board and the log in its first line.
- In solo mode, leave out the sections from "Lead of a team" to "Shared directory" and the row In review, and say that the lead does and checks all the work.

~~~~mdx
# Project: Export orders

**Goal:** users can export their orders as a CSV file.

<Badge tone="accent" dot="pulse">In review</Badge> 1 of 4 tasks is done. Task 2 is in review, and task 3 waits for your decision.

> [!IMPORTANT]
> **Decisions needed**
> - **Task 3:** is a fixed set of columns enough for now? I suggest yes, and to drop task 3.

<Diagram id="plan" caption="The tasks in the order they are done.">

```json
{
  "nodes": {
    "t1": {"box": "[1. Export endpoint](#task-1-export-endpoint)"},
    "t2": {"box": "[2. Download button](#task-2-download-button)"},
    "t3": {"box": "[3. Choose the columns](#task-3-choose-the-columns)"},
    "t4": {"box": "[4. Document the export](#task-4-document-the-export)"}
  },
  "grid": ["t1 t2 t3", ". t4 ."],
  "edges": ["t1 -> t2 -> t3", "t2 -> t4"],
  "same": true
}
```

</Diagram>

| Task | Priority | Status | Assignee | Version |
|---|---|---|---|---|
| [1. Export endpoint](#task-1-export-endpoint) | High | <Badge tone="success">Done</Badge> | @coder | 1 |
| [2. Download button](#task-2-download-button) | High | <Badge tone="accent">In review</Badge> | @coder | 2 |
| [3. Choose the columns](#task-3-choose-the-columns) | Low | <Badge tone="warning">Blocked</Badge> | | 1 |
| [4. Document the export](#task-4-document-the-export) | Normal | <Badge tone="muted">Ready</Badge> | | 1 |

**Team:** Owner: you · Lead: @lead · Developer: @coder · Reviewer: @lead

**Agents:** read [How we work](#how-we-work) before you act.

## Rules

- A developer commits only after a task is approved.
- The tests pass before a review request.
- The owner approves any change to the public API.

## Task 1: Export endpoint

**Why:** there is no way to get the orders out of the shop.

**Scope:** `GET /orders.csv` returns the orders of the user who is logged in.

**Out of scope:** choosing the columns.

**Acceptance criteria:** the file has a header line and one row for each order.

**Result:** commit 4f2a9c1: [orders.ts](src/api/orders.ts?diff=4f2a9c1~1..4f2a9c1), [orders.test.ts](tests/orders.test.ts?diff=4f2a9c1~1..4f2a9c1). Dates are in UTC, which the task did not say.

## Task 2: Download button

**Why:** the endpoint of task 1 has no way in from the page.

**Scope:** a button on the orders page that downloads the file. Depends on task 1.

**Out of scope:** choosing the columns.

**Acceptance criteria:** a click downloads a file with one row for each order on the page.

**Changes:** v2: the button is also shown when the list is empty.

**Result:**

## How we work

This board is `project-export-orders.mdx`, and its log is `project-export-orders-log.md`. Only the lead writes them. The board holds the truth: read it again before each step, and follow it when a message says something else.

### Statuses

| Status | Set when | Badge tone |
|---|---|---|
| Backlog | The task is written, and the owner has not agreed to it | `muted` |
| Ready | The owner agreed. It can still depend on a task that is not done | `muted` |
| In progress | Work has started, or a review asks for changes | `accent` |
| In review | A review request reached the lead. With another reviewer, the task stays In progress | `accent` |
| Blocked | It waits for the owner | `warning` |
| Done | The work is approved and finished, and the result is on the board | `success` |
| Won't do | It is dropped, with the reason in the result | `error` |

### Lead

- **To continue** in a new session or after your context was compacted, read this board and the end of the log. If the board names another session as the lead, ask the owner to end that session, and put your name here before you change anything else.
- **Edit only the lines you must,** because the owner may have edited the board. A change of status is an edit in the table and in the status line. The status badge is `accent` with `dot="pulse"` while agents work, `warning` when the project waits for the owner, and `success` when it is finished.
- **When the owner asks for something,** write it here first, as a new task where you can. Start it when the owner agrees, or at once if the Rules let you decide. Add a lasting wish or limit of the owner to the Rules.
- **When a decision is not yours by the Rules,** write it under "Decisions needed" at the top with your suggestion, set the task to Blocked, and ask the owner. Remove the block when nothing waits.
- **A task** has the parts of the tasks above, for a reader with no other context, and is small enough to review in one go. State as fact only what you checked. Its number and heading never change. Its version grows when the text changes after work started, with a note under **Changes**.
- **When a task is done,** set Done, and fill the result: a link to the change in each file, where it differs from the task, and what stays open. Then start the Ready task of the highest priority whose earlier tasks are done. Build one task at a time.
- **Log** only Kickoff, Decision, Blocked, Done, and Won't do, each as a new line at the end. A Done line names where the result is, such as the commit. Never change a line; correct a mistake with a new one.
- **When all tasks are Done or Won't do,** check the final state yourself, and tell the owner what changed, what they must do by hand, and what is open.

### Lead of a team

- **Board first, message second.** Change the task, then send the Handoff or Change. A message holds no requirement that the task lacks.
- **Set In review** before you answer a review request.
- **After a third request for changes,** ask the owner how to go on before the developer gets it, then send a Change. If the task is dropped or goes to another developer, the Change says so.
- **Give a second developer** only work that changes no files, such as research, unless the owner gave it a checkout of its own.
- **After each message** you send or receive, tell the owner in a few everyday words what happened, what it means for them, and what you did not check.

### Developer

1. Read the task here, not only the message, and check what it claims. If it is unclear, wrong, or risky, send a Question with your proposal before you build.
2. Build it, then read the task again. If its version is newer than what you built, do the change first.
3. Send a review request to the reviewer. Change nothing until the answer.
4. After Approved, read the task again. If its version is newer than what was approved, do the change and ask for review again. Otherwise commit exactly what was approved, if the Rules let you, and send Done to the lead. Any later edit needs a new review.
5. If the owner asks you directly for work that is not on the board, send it to the lead as a Question before you build.

### Reviewer

1. Read the task and the Rules, then the change. If the request names an older version than the board, answer with the version on the board and do not review.
2. Do not change the developer's files. Try the result as a user would, and check each acceptance criterion.
3. Under "Must fix", name only what breaks the task, a rule, or something that worked before, with the steps that show it. The rest is optional.
4. Send the review to the developer. When you request changes a third time, send it only to the lead.

### Messages

One task for each message. The first line has the task, its version, and the kind, such as `Task 2 v1 · Handoff`.

| Kind | From, to | Contains |
|---|---|---|
| Handoff | Lead to developer | The full path of the board, "read How we work first", and who reviews |
| Change | Lead to developer | What changed in the task, and why |
| Question | Anyone to lead | One question, and what you do until it is answered |
| Answer | Lead to whoever asked | The answer, when the task stays as it is. If the task changes, send a Change instead |
| Review request | Developer to reviewer | The full path of the board, "read How we work first", the changed files, what you checked, what differs from the task, and what you did not test |
| Approved, or Changes requested | Reviewer to developer | "Must fix" with numbered items, then "Optional" |
| Done | Developer to lead | Where the result is, and who approved it |

- Send nothing that the board already says.
- A message reaches an agent only when its turn ends, so a Change can wait unseen.
- When a post is refused because of a team chat limit, do not try another way. Tell your user what waits. The lead also brings the board up to date.
- If a message of yours was wrong, send the same first line with `Correction`.

### Shared directory

All agents work in one directory, on one branch, so one agent can destroy or commit what another did.

- Never run a command that discards or moves uncommitted work, such as `git stash`, `git reset`, `git checkout`, `git switch`, `git restore`, or `git clean`. Undo your own edits by editing.
- Only the developer of the current task commits, and names each file in the commit command. If the board is in git, the lead commits it between tasks.
- When a task is blocked, dropped, or given to another developer, its developer saves its edits as a patch file outside the repository, removes them, and tells the lead where the patch is. The lead hands off the next task after that.
~~~~

Tasks 3 and 4 have a section like the others, which this example leaves out.

The top of the board is what I look at, so it answers three things without scrolling: where the project is, what waits for me, and what comes next.

- **Status line:** a badge with the state of the project, how many tasks are done, and one sentence.
- **Decisions needed:** only what I must decide, each with your suggestion. Leave the block out when nothing waits.
- **Picture:** the order of the tasks, and which depend on which. It shows no status and changes only when the tasks do. Leave it out when no task depends on another.
- **Table:** the only place for priority (High, Normal, Low), the exact status, assignee, and version. The version starts at 1.
- **Acceptance criteria of a trial:** which result keeps the work, and which drops it.
- **Rules:** what holds for this project only, such as what you may decide alone.

## Log

```md
# Log: Export orders

| Time | Task | Event | Note |
|---|---|---|---|
| 03-14 10:02 | | Kickoff | @coder develops, @lead reviews |
| 03-14 10:52 | 1 | Done | commit 4f2a9c1, approved by @lead |
| 03-14 11:30 | 2 | Decision | the owner wants the button for an empty list too |
| 03-14 11:34 | 3 | Blocked | is a fixed set of columns enough? |
```
