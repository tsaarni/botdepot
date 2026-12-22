---
name: botdepot-review
description: Review a change for bugs and explain it by behavior, with diagrams and links to the diff
disable-model-invocation: true
argument-hint: "[pull request | branch | commit range] [focus]"
---
Review the change named in the arguments: a pull request, a branch, or a commit range, optionally followed by what to focus on. Without arguments, review the current branch, committed and uncommitted, against the default branch.

I review many changes, most of them written by AI, and cannot read every line. Tell me within seconds whether to merge, what can break, and what needs my judgment. Then help me understand the change well enough to own it.

## Get the change

Never stash, reset, or switch my branch, and never write to GitHub. Fetch a pull request with `git fetch origin +pull/N/head:pr/N` and review the commit `git rev-parse pr/N` points to. Build and test in a separate worktree, and remove it afterwards. Read the stated intent: the description, linked issues, commit messages, unresolved review comments, failing checks, and the project's rules.

## Review

- Split the change into behaviors: what a user or caller can now do, or what now happens differently. Most changes have one to five; the rest is plumbing.
- Compare the intent with the diff. Flag what the description does not mention: unrelated edits, refactors, changed defaults, new dependencies or permissions.
- For each deleted or replaced line, name what it guaranteed and find where the new code still does.
- Check the callers of every changed function, type, format, and config.
- Check whether the tests run the changed code or mock it away, and which failure paths no test reaches.
- Report a defect only with a trigger and a wrong outcome you traced in the code. Drop what is handled elsewhere, existed before the change (unless the change exposes it), or is style. When it depends on runtime conditions you could not verify, keep it and say what would confirm it. A clean review is a valid result.

## Present

Organize by behavior, never by file, and state each finding once. Write in the language of our conversation; the names below describe the parts, not fixed headings.

1. `# Review: <what the change does>`, linking the pull request and naming the commit, as in `#7703 at f7b263a`. Without a pull request, name the commit as plain text.
2. **Verdict** in one line: ready, needs changes, or blocked; the number of bugs and questions; and what backs it: the builds and tests you ran, or that you only read the code.
3. Two or three sentences on what the change does as a whole. Add a line when it changes an outside surface (API, route, schema, config, permissions, dependencies) or does more than its description says.
4. **Needs your attention**, when there are findings: a walkthrough, most severe first. Each item gives the trigger and the wrong outcome in one sentence, whether it is confirmed, and a fix, and links its lines with the title `"bug"`, `"question"`, `"suggestion"`, or `"nit"` inside the link: `[parse](src/a.ts?diff=main...f7b263a#L42 "bug")`.
5. **Your call**, when there is any: decisions that are not defects, such as a design trade-off, a compatibility risk, or something to try by hand.
6. A table of the behaviors, each linked to its section, with `<Icon name="circle-check" tone="success" />`, `<Icon name="circle-help" tone="warning" />`, or `<Icon name="circle-x" tone="error" />`.
7. One section per behavior, in an order that builds understanding:
   - `## N. <the behavior as a statement>`, then one or two sentences from the user's or caller's view.
   - A diagram of how it works, with before and after side by side when it changes existing behavior. A finding that spans several parts shows in the diagram as a warning. Skip the diagram when the behavior lives in one function.
   - **How it works**: a walkthrough in the order the code runs. Give an item that holds a finding the finding's title.
   - **Checked**: the riskiest path you traced and found handled, linked.
   - **Tests**: what covers the behavior, and what no test reaches.
8. **Also changed**: one line on the plumbing.

Link changed lines with `?diff=<base>...<commit>` and untouched code with `?rev=<commit>`, using the pull request's base branch and the reviewed commit, never a branch name, so the links survive new pushes. For more than five behaviors, write the review as an `.mdx` file in the repository, uncommitted, check it, and link it in your reply.
