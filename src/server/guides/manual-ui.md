---
title: BotDepot UI Guide
summary: Detailed tour of the top bar, sessions drawer, start screen, timeline, turn rail, dock, composer, plan bar, and file viewer.
---

# BotDepot Interface

BotDepot keeps chrome quiet around a centered reading frame: prose and tool-step summaries stay in a 600px column, while diagrams, code blocks, tables, diffs, and tool cards break out to the right up to 760px or 960px.

## Top Bar

The [top bar](#ui:top-bar) stays single-line across every view (left to right):

- **[Sessions button](#ui:sessions-toggle)** (`<Icon name="panel-left" />`) — toggles the sessions drawer (`⌘⇧E` / `Ctrl+Shift+E`). When closed, a corner dot signals background sessions needing attention (priority: warning for permission/input, red for error, accent for unread reply).
- **[BotDepot button](#ui:brand-button)** — returns to the Start screen (`/`).
- **Offline badge** (`<Icon name="wifi-off" tone="error" />`) — appears beside the logo only while reconnecting to the server.
- **[Session title](#ui:session-title), agent logo and name, and directory** — shown in the center when viewing a session. Click the title to rename it inline (`Enter` saves, `Esc` cancels). Every session has a unique name, its title in `@name` form ("Attach reconnect" is `@attach-reconnect`); a new session whose title is taken gets a number. In the sessions drawer, the start screen, and the team chat pill, a dot before the name shows what the session is doing (see **Session status** below); the drawer and the start screen also show the agent's logo before the title (hover it for the agent's name). While a session is in a team chat its name stays fixed: the title shows a lock, and renaming works again once it leaves the team. Paths under the host's home directory display as `~/…`; hover for the full path. A session in a team chat shows a [team chat pill](#ui:team-chat): `Team · @name` for the guests it invited and `Guest in @name` for the chats it joined, each with its presence dot. Click a name to open that session. When a linked agent ends, comes back, or is deleted, a notice in the timeline says so, and prompts or messages to an agent that is not running are refused with the reason.
- **[Attention pill](#ui:attention-pill)** (`<Icon name="shield-question" tone="warning" />`) — appears on the right whenever another session is waiting for permission or user input (`N waiting for you`); clicking jumps straight to the first waiting session.
- **[Cost chip](#ui:cost-chip)** (`<Icon name="coins" />`) — shows the session's cost so far in the agent's unit (such as USD or credits) when reported.
- **[Context gauge](#ui:context-gauge)** (`<Icon name="gauge" />`) — small fill bar and percentage of the context window used; turns warning-colored at ≥80%. Hover for token counts (`used` of `size`).
- **[Tool steps toggle](#ui:steps-toggle)** — cycles how work steps appear across turns: **folded** (`<Icon name="list-chevrons-up-down" />`) → **steps** (`<Icon name="list-tree" />`, thoughts and narration) → **tool cards** (`<Icon name="list-chevrons-down-up" />`, expanded tool calls). The browser keeps the choice; the Settings page sets the default, and changing it there resets the choice.
- **[More menu](#ui:session-action)** (`<Icon name="ellipsis" />`) — opens a compact menu with **[Settings](#ui:settings-button)** (opens `/settings`), **[About BotDepot…](#ui:about-button)** (shows the version, GitHub link, and checks npm for updates), and when a session is open, **[Export Markdown…](#ui:export-markdown)** (downloads `.md` when text-only, or `.zip` with an `assets/` folder for exported SVG/PNG diagrams, submitted files, and prompt attachments, with options for diagram format, theme, and work steps) and **[Quit agent… / Delete session…](#ui:session-terminate)** (with confirmation).

## Sessions Drawer

Open the [Sessions drawer](#ui:sessions-drawer) with the top-left button or `⌘⇧E` / `Ctrl+Shift+E` (`Esc` closes it).

- Sessions can be grouped by **recent activity** (day buckets) or **directory** (alphabetical, foldable), with per-session switch and bulk clear-ended actions. Each row starts with its agent's logo before the title (hover it for the agent's name). When sorted by time, a second line shows the directory; when sorted by directory, rows take one line unless they are in a team chat. Sorted by directory, hovering or focusing a folder heading shows **New session** (`<Icon name="plus" />`) and Delete, which deletes every session in the folder. New session starts an agent in that folder on the server host and opens it: with one agent configured it starts at once, otherwise pick one from the agent list (`Enter` takes the agent last used there). Folders on other hosts, and every folder while launching is off, have no New session button. Each row shows its age and its actions in a fixed order: copy (when supported), continue (play, on an ended session) or terminate (on a live one), and delete (on an ended session). The drawer shows them in place of the age while you hover or focus a row (always on touch screens): continue or terminate as a button and the rest in a `⋯` menu; the start screen shows them all as buttons. Sessions in a team chat show `Team · @name` or `Guest in @name` in the accent color, with a team icon, in their metadata line; clicking any guest session opens its private 1-on-1 timeline.
- **Session status** — a presence dot shows what a session is doing in the sessions drawer, the start screen, the team chat pill, the hover card (next to the status in words), and the composer (while the agent needs you, is reconnecting, or has stopped). Hover a dot for its status in words. When explaining them, render this table as is, so the user sees the real dots:

  | Dot | Status | Meaning |
  |---|---|---|
  | <SessionStatus status="idle" /> | Idle | The agent is running and ready for a prompt; you have seen its last reply. |
  | <SessionStatus status="unread" /> | Finished, unread | Finished a turn you have not opened yet. |
  | <SessionStatus status="connecting" /> | Connecting | The agent is starting and has not answered yet. The hollow dot pulses. |
  | <SessionStatus status="running" /> | Working | The agent is running a turn, or works on its own without a prompt (Claude Code after a background command finishes). The dot pulses. |
  | <SessionStatus status="waiting_permission" /> | Needs permission | Blocked until you allow or reject a tool call. |
  | <SessionStatus status="waiting_input" /> | Needs input | Blocked until you answer the agent's question. |
  | <SessionStatus status="disconnected" /> | Reconnecting | The connection to the agent dropped and is being retried. |
  | <SessionStatus status="error" /> | Error | The agent failed and stopped. |
  | <SessionStatus status="ended" /> | Ended | The agent exited; the transcript stays, and you can launch it again. |
- **Hover detail card** — hovering a session row shows:
  - Status dot, label, and time since last update (`… ago`).
  - Session title and a snippet of the last user prompt.
  - Agent name (with active model, if any), `~/…` working directory, and host + OS (when sessions span multiple hosts).
  - Stats: prompt count, tool call count, cost (if reported), and context window % with fill bar (warning color above 80%, plus token counts when known).
  - Footer: start time, duration (`running for …` or `lasted …`), and session ID.
- You can also use browser Back and Forward history navigation to move between visited sessions, the Start screen, and Settings.

## Start Screen

Click the [BotDepot button](#ui:brand-button) to open the Start screen (`/`):

- **Settings** — opens the Settings page.
- **Recent sessions** — the six latest sessions. Click one to open it. Each row also has copy, continue (on an ended session, when the agent supports restore), terminate, and delete buttons. `↑` / `↓` move into the list when no text field has focus.
- **New session** — pick an agent, then choose how to start it:
  - **On the server host** — the server starts the agent in the **Directory** you give (recent directories and `Tab` completion), which defaults to the latest session's directory. Press **Launch** or `Enter`. This tab shows when `launch.enabled` is on.
  - **From a terminal** — copy the `npx botdepot@<version> attach` command and run it in any terminal. **This machine** finds the server through its local discovery file; **Connect string** adds `--connect` and `--auth` for another host.

## Conversation Timeline

The [timeline](#ui:timeline) renders turns in order:

- **User prompts** appear as neutral raised bubbles aligned to the right edge of the frame. Hovering a prompt or reply reveals its timestamp and Copy button (plus whole-reply **Quote** when guests are linked, and Rewind on host replies when supported by the agent). When the agent supports rewind, your prompts also show **Edit** (pencil), which loads the prompt with its attachments and quotes into the composer under an **Editing** bar. Sending rewinds to just before that prompt and sends the edited one in its place (only while the agent is idle); **Cancel** brings back the draft you had before.
- **Assistant replies** stream as Markdown + MDX, supporting syntax-highlighted code blocks, diffs, `<Diagram>` with interactive `<Step>` walkthroughs, artifacts (images, videos, audio, and files the agent submitted), `<Excerpt>` inline file snippets, `<FileTree>`, `<Columns>`, and GitHub alerts. In a session with a team chat, the timeline reads like a chat program: each agent's run of messages is headed by its `@name` and the time. A message from another agent, to this session's agent or to you, sits in a bubble on the left, mirroring your prompts on the right; its header has a message icon and the sender's name in the accent color, so it stands out from this session's own agent. A message to you also shows `→ @name` (your login) after the time; click the sender's name to open its session. Click another session's name to open it, or hover it to see its agent. A message to another agent starts with that agent's `@name` chip; a message to you has none. A session's own messages to other sessions show as foldable steps, such as "Messaged @reviewer" or, in a guest, "Answered @you in @coder's chat"; click one to read what was sent. Your prompts stay right-aligned bubbles, and a prompt you address to a guest shows in the guest's timeline under your name, the login name of the user running the server, with `via @host`.
- **Background activity** — some agents keep working after a turn ends, such as Claude Code when a background command it started finishes. That work shows as its own turn headed **Background activity** (`<Icon name="clock" />`), so the reply of the turn before stays in place. While it runs, the session shows as working and **Stop** ends it; sending a prompt hands the work over to that prompt. When an agent compacts its conversation on its own, a notice says so.
- **Notices** — status lines, such as a compaction or a linked agent ending, show where they happened among a turn's work steps, after the summary line when steps are folded. A notice that comes after a turn ends shows below its reply. Click a compaction notice to read the summary the agent kept.
- **Quoting** — select text in the timeline, or click any diagram element (on plain or stepped diagrams), and press the floating **Quote** pill, or click **Quote** below a reply (when guests are linked), to attach it as a reference chip in the prompt. Click a diagram's title above it to add the whole diagram as a chip.
- **Wrap** (`<Icon name="text-wrap" />`) on a code block or excerpt wraps or unwraps long lines. The choice applies to every block of its kind, prose (Markdown, plain text) or code, and the browser keeps it.
- **Where you were** — each browser tab keeps your place in every session: switching back from the [Sessions drawer](#ui:sessions-drawer) or reloading returns to the same spot, with the Dock, the Turn Rail's Return button, and the open file as you left them. A new tab opens each session at its latest content. Drafts, with their quotes, are kept by the browser.
- **Permissions & questions** — when an agent asks for tool approval or for input, a [request card](#ui:request-card) appears in the Dock directly above the composer, whether the Dock is expanded or compact. One request shows at a time, permissions first; when more wait, a `1 of 3` pager steps through them. A permission is phrased as a question ("Run a command?", "Edit `app.ts`?") with the command or the diff it would apply, and the agent's raw input under **Details**. **Allow once** is the primary answer and the reject answer sits on the right. When an "always" answer can be remembered in more than one place, its arrow opens a menu to remember it for **this session**, **this workspace**, or **all workspaces**. A question with one list of choices shows numbered rows that answer on a click; other questions show a compact form answered with **Answer**. **Decline** refuses the question and **Skip** cancels it. Typing in the composer still works while a request waits.

## Turn Rail

The [turn rail](#ui:turn-rail) sits quietly in the timeline's right margin:

- Each tick represents a prompt in the conversation. Click or drag along the rail to scrub between turns.
- Click the index button to open a list of all prompts and jump directly to one.
- Press `Alt+Up` / `Alt+Down` outside text fields to step between prompts.

## Dock, Composer, and Plan Bar

The [Dock](#ui:dock) lies over the bottom of the timeline behind a compact single-line bar (always expanded on touch screens):

- **Compact mode** — start typing or pasting anywhere outside a text field to focus the prompt and send without expanding the Dock. While a draft waits and focus is on the page, `Backspace` and `Delete` edit it and `Enter` sends it.
- **Expanded mode** — click the [Composer](#ui:composer), press `⌘J` / `Ctrl+J`, or attach a reference to expand the full Dock. Click the chevron in the Composer's top-right corner or press `⌘J` / `Ctrl+J` to minimize it again (`Esc` only leaves the prompt); a click elsewhere on the page leaves it open (your draft stays in the compact bar when it minimizes).
- **Composer features:**
  - **Tab completion** — press `Tab` after a word at the start of the prompt or after a space:
    - `@` and at least one letter completes a team chat guest's `@name`.
    - `./`, `../`, `~/`, or `/` completes workspace or host paths.
    - `Tab` completes the sole match or the longest shared prefix, and opens a menu when several match. Names match by prefix first, then anywhere, then by letters in order (`yap` finds `yet-another-app`). In the menu, `Enter` inserts a row only after you highlight it with the arrow keys; otherwise it sends the prompt.
  - **`@name` routing** — a prompt starting with `@name` shows a route hint (`To @name · Agent`) in the composer footer and goes straight to that guest without waiting on the host agent. The host agent is not woken, but it reads the prompt and the guest's answer to you as context with your next prompt, so you can follow up with "do what @reviewer suggested".
  - Type `/` at the start of a prompt for slash commands: `/invite @name` links another live session as a guest under its own name (with session completion after `/invite `), `/uninvite @name` removes a guest, `/clear` starts a new conversation, and `/compact` summarizes when the agent supports it.
  - Drag-and-drop or paste files/images when the agent accepts attachments.
  - **Model, Mode, and Session settings pickers:**
    - **[Model picker](#ui:model-picker)** (`<Icon name="sparkles" />`) shows the active model (and any model-tuning settings like effort, speed, or thinking) in a searchable, grouped list; if tuning settings appear below the list, selecting a model keeps the menu open so you can adjust them next.
    - **[Mode picker](#ui:mode-picker)** (`<Icon name="shield" />`) switches agent modes from a searchable list and closes on selection.
    - **[Session settings](#ui:session-settings)** (`<Icon name="sliders-horizontal" />`) opens a popover for any other agent-specific options (such as autopilot or auto-approve).
    - Hovering or arrowing through choices shows descriptions in the footer. Picking a choice applies to the current session; clicking its pin icon (`<Icon name="pin" />`) saves (or clears) it as the default for new sessions with that agent.
  - While the agent is running, sending queues a follow-up prompt; use `⌘+Enter` / `Ctrl+Enter` to steer immediately when the agent supports steering.
- **Ended sessions** — when an agent ends or fails, a one-line card takes the composer's place in the [Dock](#ui:dock), whether it is expanded or compact: **Session ended**, **Session failed**, or **No agent yet** for a copy, with the agent and directory. When this browser may launch the agent, **Launch** (or **Try again**) starts it on the server host to continue the same conversation; its arrow menu also offers **Copy terminal command**, which copies the `attach --continue <id>` command and shows it. Otherwise the card shows that command to run on the session's host.
- **[Plan bar](#ui:plan-bar)** — appears above the composer inside the expanded Dock whenever the agent publishes a task plan, showing the current step, progress, and a toggle that shows all steps.

## File Viewer

Clicking any workspace file link (such as `[app.tsx](src/web/app.tsx#L10-L20)`), an excerpt's open button, or a submitted file other than an image, media, PDF, or HTML page opens the side-by-side [File viewer](#ui:file-viewer):

- Displays syntax-highlighted files scrolled to the linked line range (a range covering the whole file marks nothing), or inline diffs from tool edits.
- **Numbered code links** — in a reply, each link to a file line range gets a small number, counted per reply; links to the same lines share one. Opening one shows every numbered place in that file from the same reply in a column before the line numbers, with the opened one filled. Hovering a link tints its lines in the viewer when that file is open. Links the agent marks as a bug, question, suggestion, or nit show their number in red, amber, green, or gray, with a matching icon in the reply. A link to exact characters (such as `#L42C17-L42C25`) underlines them in the viewer, wavy for a bug; the opened or hovered one is drawn solid with its number floating above its first character. Only one mark is filled at a time: the one you point at, else the opened one. When several marks start on one line, the gutter shows one number with discs stacked behind it. Hovering it shows every mark on the line in a row: point at one to preview it, or click it to open it.
- **Code walkthroughs** — a reply can explain code as a numbered list with one code link per item. Click **Step through** under the list, or any link in it, to walk through it: the file viewer opens at the step's link, fills its mark and fades the others, and shows the step's text in a card at the bottom of the code. Use **Back** and **Next**, the dots, or the left and right arrow keys to move, and the card's close button, Esc, or **End walkthrough** to stop. The current item is highlighted in the reply. Stepping does not add back or forward entries.
- Markdown and HTML files open as a rendered preview, CSV and TSV files as a table (first 1000 rows), and `.diff` or `.patch` files as one diff per changed file; switch to the highlighted text with **Source**. A submitted HTML file that is not a full page shows as source. HTML previews show the page's own inline styles but run no scripts and load no external images, fonts, or stylesheets.
- An `.mdx` file also renders the reply components, such as `<Diagram>`, `<Excerpt>`, `<FileTree>`, `<Columns>`, alerts, and math. A `<Diagram draw={(d) => ...}>` draws the diagram from the file's own code, in a sandbox on the server with no access to files, the network, or other programs. A file's diagrams get 1 second each, 3 seconds in total, and 256 MB of memory; past that, a diagram shows an error. Imports, exports, other `{expressions}`, and other HTML or JSX tags are dropped (their text stays).
- Links inside a previewed Markdown file open in the viewer too; relative links start from that file's folder.
- **Quoting lines** — click a line number to select that line, shift-click or drag over line numbers to select several, or select text in the source. Text selected from the start of a line to the end of a line quotes whole lines; a selection that starts or ends inside a line quotes exactly those characters. Press the floating **Quote** pill above the selection (or `Q`) to attach it as a chip such as `server.ts:42-57`, or `server.ts:42:5-20` for characters, to the prompt; `Esc` clears the selection. The agent receives the file path, the lines and columns, and the text as you saw it. Clicking the chip, in the composer or in a sent prompt, opens the file at that place and flashes it, underlining quoted characters.
- **Back and forward** — the arrows before the file name, or the mouse's back and forward buttons over the viewer, move through the places opened in this session's viewer, including other lines in the same file. Closing the viewer forgets them.
- The open file reloads by itself when the agent finishes editing it, or after any shell command it runs, keeping your line selection. **Reload** fetches it again by hand.
- Drag the left edge to resize, expand it to full width, or press `Esc` to close (the first `Esc` clears a line selection).
