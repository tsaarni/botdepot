---
title: BotDepot User Manual
summary: BotDepot's interface area by area, with `#ui:<spot>` links that point at its controls. Shortcuts and settings have their own guides.
---

# BotDepot User Manual

BotDepot is a local web UI for ACP coding agents: streaming Markdown replies, diagrams, a side-by-side file viewer, group chat between sessions, and session management. Guide `manual-shortcuts` lists keyboard shortcuts; `manual-agents` lists what works differently with each agent; `manual-settings` covers the Settings page, `config.yaml`, file locations, permission rules, launching or attaching agents, TLS, and security. For conceptual questions (session lifecycle, how remote attach authenticates), draw a diagram (guide `diagram`).

Prose stays in a centered 600px column; diagrams, code, tables, diffs, and tool cards widen to the right up to 760px or 960px.

## Pointing at the UI

Link a control as `[the Dock](#ui:dock)`: hover outlines it; click flashes it and opens collapsed chrome (Dock, Sessions drawer, More menu). Use only spot IDs linked in this guide. For a view not on screen (Settings page, Start screen), link the control that opens it (`#ui:settings-button`, `#ui:brand-button`).

## Top Bar

The single-line [top bar](#ui:top-bar), left to right:

- **[Sessions button](#ui:sessions-toggle)** (`<Icon name="panel-left" />`) toggles the Sessions drawer (`⌘⇧E` / `Ctrl+Shift+E`). When closed, a dot flags background sessions that need you: warning for permission or input, red for error, accent for an unread reply.
- **[BotDepot button](#ui:brand-button)** opens the Start screen (`/`).
- **Offline badge** (`<Icon name="wifi-off" tone="error" />`) shows while reconnecting to the server.
- **[Session title](#ui:session-title)** with the agent's logo and name and the directory (`~/…`; hover for the full path). Click the title to rename (`Enter` saves, `Esc` cancels). Names are unique and double as `@name` ("Attach reconnect" is `@attach-reconnect`); a taken title gets a number. A session in a team chat cannot be renamed (the title shows a lock).
- **[Team chat pill](#ui:team-chat)**: `Team · @name` for the guests a session invited, `Guest in @name` for chats it joined, each with a status dot; click a name to open that session. When a linked agent ends, returns, or is deleted, a timeline notice says so; prompts and messages to an agent that is not running are refused with the reason.
- **[Attention pill](#ui:attention-pill)** (`<Icon name="shield-question" tone="warning" />`): `N waiting for you` while other sessions wait for permission or input; click to jump to the first.
- **[Cost chip](#ui:cost-chip)** (`<Icon name="coins" />`): cost so far in the agent's unit (USD, credits), when reported.
- **[Context gauge](#ui:context-gauge)** (`<Icon name="gauge" />`): context window used, warning-colored at 80% or more. Click it for token counts, cost, and, when the agent reports them (guide `manual-agents`), the account's usage limits: each limit's share used and when it resets. Limits cover the whole account, not the session, and are read anew each time the popover opens.
- **[Tool steps toggle](#ui:steps-toggle)** cycles how work steps show: **folded** (`<Icon name="list-chevrons-up-down" />`), **steps** (`<Icon name="list-tree" />`, thoughts and narration), **tool cards** (`<Icon name="list-chevrons-down-up" />`). The browser keeps the choice; the default is set on the Settings page, and changing it there resets the choice.
- **[More menu](#ui:session-action)** (`<Icon name="ellipsis" />`): [Settings](#ui:settings-button); [About BotDepot…](#ui:about-button) (version, GitHub link, npm update check); with a session open, [Export Markdown…](#ui:export-markdown) (`.md`, or `.zip` with a folder holding the `.md` and, beside it, diagrams as SVG/PNG, submitted files, workspace images, and attachments; options for diagram format, theme, and work steps) and [Terminate agent… / Delete session…](#ui:session-terminate) (confirmed). An agent can write the same export into a folder in the workspace.

## Sessions Drawer

The [Sessions drawer](#ui:sessions-drawer) opens with the top-left button (`Esc` closes it).

- Group by **recent activity** (by day; a second line shows the directory) or **directory** (alphabetical folders, one line per row unless in a team chat). Each row, here and on the Start screen, starts with the agent's logo (hover for its name). **Clear ended** removes ended sessions.
- A folder heading shows, on hover or focus, **New session** (`<Icon name="plus" />`), which starts an agent in that folder on the server host (at once with one agent configured, else pick one; `Enter` takes the agent last used there), and Delete, which deletes every session in it. Folders on other hosts, and all folders while launching is off, have no New session.
- Row actions, in order: copy (when supported), continue (play, ended session) or terminate (live session), delete (ended session). They replace the age on hover or focus (always on touch screens): continue or terminate as a button, the rest in a `⋯` menu. If continue fails, a pane under the button shows why, with **Try again**.
- Team chat sessions show `Team · @name` or `Guest in @name` with a team icon in accent color. Clicking a guest session opens its private 1-on-1 timeline.
- **Hover card**: status dot, label, and age; title and the last prompt; agent (and model), directory, and host and OS when sessions span hosts; prompt and tool call counts, cost, and context use (warning above 80%, with token counts); start time, duration (`running for …` or `lasted …`), and session ID.
- Browser Back and Forward move between visited sessions, the Start screen, and Settings.

**Session status**: a dot shows what a session is doing in the drawer, the Start screen, the team chat pill, the hover card, and the composer (while the agent needs you, reconnects, or has stopped). Hover a dot for its status. When explaining them, render this table as is, so the user sees the real dots:

| Dot | Status | Meaning |
|---|---|---|
| <SessionStatus status="idle" /> | Idle | Running and ready; you have seen its last reply. |
| <SessionStatus status="unread" /> | Finished, unread | Finished a turn you have not opened. |
| <SessionStatus status="connecting" /> | Connecting | Starting, not answering yet. The hollow dot pulses. |
| <SessionStatus status="running" /> | Working | Running a turn, or working on its own, such as after a background command finishes. The dot pulses. |
| <SessionStatus status="waiting_permission" /> | Needs permission | Blocked until you allow or reject a tool call. |
| <SessionStatus status="waiting_input" /> | Needs input | Blocked until you answer its question. |
| <SessionStatus status="disconnected" /> | Reconnecting | The connection dropped and is being retried. |
| <SessionStatus status="error" /> | Error | The agent failed and stopped. |
| <SessionStatus status="ended" /> | Ended | The agent exited; the transcript stays and it can be launched again. |

## Start Screen

The Start screen (`/`, from the [BotDepot button](#ui:brand-button)):

- **Settings** opens the Settings page.
- **Recent sessions**: the six latest, with copy, continue (ended, when the agent supports restore), terminate, and delete buttons. `↑` / `↓` move into the list outside text fields.
- **New session**: pick an agent, then **On the server host** (shown when `launch.enabled` is on): the server starts it in the **Directory** you give (recent directories, `Tab` completion; defaults to the latest session's), with **Launch** or `Enter`. Or **From a terminal**: copy the `npx botdepot@<version> attach` command; **This machine** finds the server through its local discovery file, **Connect string** adds `--connect` and `--auth` for another host.

## Conversation Timeline

The [timeline](#ui:timeline) shows turns in order:

- **Prompts** are right-aligned bubbles. Hovering a prompt or reply shows its time and Copy, plus **Quote** on replies when the session is in a team chat and Rewind on host replies when the agent supports it. With rewind support, prompts also have **Edit** (pencil): it loads the prompt, attachments, and quotes into the composer under an **Editing** bar; sending (only while the agent is idle) rewinds to before that prompt and sends the edit, and **Cancel** restores your previous draft.
- **Replies** stream as Markdown with components: highlighted code, diffs, diagrams and charts with steps (pointing at a chart shows the values at that x), artifacts (images, video, audio, files), workspace images, excerpts, file trees, columns, and GitHub alerts.
- **Team chat** looks like any other chat. Messages between agents fold into cards like tool calls, such as "To @reviewer" or "From @reviewer" with a bot icon, an arrow for sent (↗) or received (↙), a preview of the text, and the time on the right; click one to read the whole message. Agents answer only messages that ask a question or for work, not greetings or thanks, and tell you in a short line what they did. A message another agent sends to you shows open under its "From @name" line. A prompt to another agent starts with its `@name` chip, which opens that agent's session. In a guest, a message to you in the host's chat folds the same way, as "To @you in @coder's chat", and a prompt you address to the guest from the host shows as your message.
- **Background activity** (`<Icon name="clock" />`): work an agent does after a turn ends (when an agent picks up a finished background command) gets its own turn, so the previous reply stays put. It shows the session as working; **Stop** ends it, and a new prompt takes it over.
- **Earlier conversations**: after `/clear`, a line at the top of the timeline, such as "3 conversations", opens the [conversation switcher](#ui:earlier-conversations): every conversation of the session, the current one first ("New conversation" while it has no prompts), then the others newest first by the agent's title or the first prompt, with a search field. Click another to read it in place of the current one; the line then names it, and a card in the composer's place offers **Back to current** and **Resume**, since prompts only go to the current conversation. Your draft waits until you are back. Hovering a row shows **Resume** (`<Icon name="undo-2" />`, when the agent can reopen sessions and no turn runs), which switches the agent back to that conversation and sets the current one aside in its place, and **Delete** (`<Icon name="trash-2" />`). The footer shows the disk space the others take and **Delete all but current…**, which asks first. Deleting removes the attachments and diagrams only those conversations use; the current conversation and the prompt history stay. Sessions from before this feature show the line after their next `/clear`.
- **Notices** (a compaction, including one the agent did on its own; a linked agent ending; warnings the agent reports outside its reply, such as a rate limit or an MCP server that failed to start) sit where they happened among the work steps, after the summary line when folded, or below the reply when after the turn. Click a compaction notice for the summary the agent kept.
- **Quoting**: select text or click a diagram element and press the floating **Quote** pill, or **Quote** under a reply (in a team chat), to attach a reference chip. Click a diagram's title to quote the whole diagram.
- **Wrap** (`<Icon name="text-wrap" />`) on a code block, an excerpt, or the [File viewer](#ui:file-viewer) toggles line wrapping for every view of its kind (prose or code); the browser keeps it. Prose (Markdown, MDX, plain text) starts wrapped, code does not; unwrapped lines scroll sideways.
- **Where you were**: each tab keeps your place per session (scroll, Dock state, the [turn rail](#ui:turn-rail)'s Return button, the open file) across switching and reloads; a new tab opens at the latest content. The browser keeps drafts with their quotes.
- **Permissions and questions** show as a [request card](#ui:request-card) above the composer, Dock compact or expanded; typing still works. One shows at a time, permissions first, with a `1 of 3` pager. A permission reads as a question ("Run a command?", "Edit `app.ts`?") with the command or diff, and raw input under **Details**; **Allow once** is primary, reject sits on the right. An "always" answer's arrow remembers it for **this session**, **this workspace**, or **all workspaces**. A question with one list of choices answers on a click of a numbered row; others show a form with **Answer**, **Decline** (refuse), and **Skip** (cancel).

## Turn Rail

The [turn rail](#ui:turn-rail) in the timeline's right margin has a tick per prompt: click or drag to scrub. Its index button lists all prompts to jump to. `Alt+Up` / `Alt+Down` step between prompts outside text fields.

## Dock, Composer, and Plan Bar

The [Dock](#ui:dock) lies over the timeline's bottom as a compact one-line bar (always expanded on touch screens).

- **Compact**: type or paste anywhere outside a text field to write and send without expanding. While a draft waits and the page has focus, `Backspace` and `Delete` edit it and `Enter` sends it.
- **Expanded**: click the [Composer](#ui:composer), press `⌘J` / `Ctrl+J`, or attach a reference. Minimize with the top-right chevron or `⌘J` / `Ctrl+J`; `Esc` only leaves the prompt, and clicks elsewhere keep it open. The draft stays when minimized.
- **`Tab` completion** after a word at the prompt start or after a space: `@` completes the `@name` of a guest or, in a guest session, its host (with only one, `@` and `Tab` is enough); any other word completes a path relative to the session directory, or after `~/` or `/`. It fills the sole match or the longest shared prefix, else opens a menu. A word without `/` takes `Tab` only when a name starts with it, so elsewhere `Tab` moves focus as usual. Names match by prefix, then anywhere, then by letters in order (`yap` finds `yet-another-app`). In the menu, `Enter` inserts only a row highlighted with the arrow keys; otherwise it sends.
- **`@name` routing**: a prompt starting with `@name` shows `To @name · Agent` and goes straight to that guest, or from a guest session to its host. This session's agent is not woken but reads the prompt and the answer with your next prompt ("do what @reviewer suggested").
- **Slash commands** at the prompt start: `/invite @name` links a live session as a guest (completes session names), `/part @name` removes a guest or, in a guest session, leaves that host's chat (completes linked names), `/clear` starts a new conversation and sets the current one aside (see Earlier conversations above). Some agents add commands that BotDepot runs through the agent's own methods, listed in the slash menu (guide `manual-agents`); their output shows as a notice you can open, and the agent does not see it. A notice from a command BotDepot runs names the command. A command the agent offers itself under the same name takes its place.
- **Skills** in the slash menu, tagged Skill, are prompts BotDepot ships: `/botdepot-review [pull request, branch or commit range] [focus]` asks the agent to review the change for bugs and explain it by behavior, with diagrams, a walkthrough of the findings, and diff links. When you send it, BotDepot replaces the command with the skill's prompt and sends that to the agent; the timeline and the prompt history keep what you typed. For prompts of your own, use your agent's skills or prompt files: the agent lists them in the slash menu as its own commands. A command the agent or BotDepot offers under the same name takes the skill's place.
- Drop or paste files and images when the agent accepts attachments.
- **[Model picker](#ui:model-picker)** (`<Icon name="sparkles" />`): searchable, grouped models; tuning settings (effort, speed, thinking) below the list keep the menu open after picking a model. **[Mode picker](#ui:mode-picker)** (`<Icon name="shield" />`): searchable modes, closes on pick. **[Session settings](#ui:session-settings)** (`<Icon name="sliders-horizontal" />`): other agent options (autopilot, auto-approve). Choices show descriptions in the footer and apply to the session; the pin (`<Icon name="pin" />`) saves or clears one as the agent's default for new sessions.
- While the agent runs, sending queues the prompt; `⌘+Enter` / `Ctrl+Enter` steers right away when the agent supports it.
- **Ended sessions**: a one-line card replaces the composer, Dock compact or expanded: **Session ended**, **Session failed**, or **No agent yet** (a copy), with agent and directory. If this browser may launch, **Launch** (or **Try again**) restarts the agent on the server host in the same conversation; its arrow menu has **Copy terminal command**, which copies and shows `attach --continue <id>`. Otherwise the card shows that command to run on the session's host.
- **[Plan bar](#ui:plan-bar)**: above the composer in the expanded Dock while the agent has a task plan; shows the current step and progress, and expands to all steps.

## File Viewer

The side-by-side [File viewer](#ui:file-viewer) opens from a file link (such as `[app.tsx](src/web/app/app.tsx#L10-L20)`), an excerpt's open button, or a submitted file other than an image, media, PDF, or HTML page.

- It shows highlighted files, or inline diffs from tool edits. A line link scrolls to and highlights its lines (a range covering the whole file marks nothing); a character link (`#L42C17-L42C25`) highlights those characters. Hovering a link tints its place when its file is open.
- **Files at a git commit**: a link with `?rev=` (such as `listener.go?rev=f7b263a#L773`), marked with a commit icon (`<Icon name="git-commit-horizontal" />`) in the reply, shows the file as it is at that commit, branch, or tag, read from the repository that holds the file, so the commit must be fetched there but need not be checked out. The header shows a commit badge with the branch pointing at that commit, if any, and the short commit; hover it for the full one. Relative links in such a file stay at the same commit. It never reloads, and lines quoted from it tell the agent the revision (the chip reads `listener.go@f7b263a:773`).
- **Changes**: a link with `?diff=`, marked with a compare icon (`<Icon name="git-compare" />`), shows the file's changes as a diff: `main...pr/7703` from where the branches split, as a pull request shows them; `main..f7b263a` between the two commits; `main` from that commit to the file on disk. The whole file shows, with added lines tinted green and marked `+`, and removed lines tinted red and marked `−` between them without a line number. The header shows a `±` badge with the comparison and the counts of added and removed lines, "new file", or "deleted"; hover it for the commits. Line links, walkthroughs, and quoting use the newer side's lines (a deleted file's older ones); removed lines cannot be quoted. A diff between two commits never reloads.
- **File walkthroughs**: a numbered list in a reply where two or more items link to lines in a file, such as a code walkthrough. **Step through** under the list, a line link in it, or a click elsewhere in an item with a line link starts it: the viewer opens at that link (the item's first), and its item and link are highlighted in the reply while the other items fade. `←` / `→` or the dots move between line links, skipping items without one; `Esc`, **End walkthrough**, or a click outside the list and the viewer stops. Each line link in the open file shows as a dot before the line numbers, with a bar along its range; the current one shows its item's number and the others fade. Pointing at a dot previews its place, clicking goes there. Links marked bug, question, suggestion, or nit show their number in red, amber, green, or gray. Stepping adds no back or forward entries.
- Markdown and HTML show as a preview, CSV and TSV as a table (first 1000 rows), `.diff` and `.patch` as one diff per file; **Source** shows the text. **Wrap** in the header wraps long lines of text and source, shared with code blocks and excerpts of the same kind. A submitted HTML fragment shows as source. HTML previews keep inline styles but run no scripts and load no external images, fonts, or stylesheets. Links in a Markdown preview open in the viewer, relative to that file.
- `.mdx` files are MDX without code (tags only, no imports or expressions) and render reply components (diagrams, excerpts, file trees, columns, alerts, math). A `<Diagram>` holding a fenced JSON block draws the diagram written in the file; one that does not compile shows its errors. As in replies, `{expressions}`, imports, and exports show as plain text, other HTML or JSX tags show only their content, and nothing in the file runs in the browser.
- **Quoting lines**: click a line number, shift-click or drag over line numbers, or select text. A selection from line start to line end quotes whole lines; one starting or ending mid-line quotes exactly those characters. The floating **Quote** pill or `Q` attaches a chip such as `server.ts:42-57` or `server.ts:42:5-20`; `Esc` clears the selection. The agent gets the path, lines and columns, and the text as shown. Clicking the chip, in the composer or a sent prompt, opens the file there, underlining quoted characters.
- **Back and forward**: the arrows before the file name, or the mouse's back and forward buttons, move through places opened in this session's viewer; closing the viewer forgets them.
- The file reloads when the agent finishes editing it or runs a shell command, keeping your selection; **Reload** refetches by hand. A file at a commit does not reload.
- Drag the left edge to resize, expand to full width, or press `Esc` to close (`Esc` first clears a selection, then leaves full width).
