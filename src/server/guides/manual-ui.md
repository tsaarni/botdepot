---
title: BotDepot UI Guide
summary: Detailed tour of the top bar, sessions drawer, start screen, timeline, turn rail, dock, composer, plan bar, and file viewer.
---

# BotDepot Interface

BotDepot keeps chrome quiet around a centered reading frame: prose and tool-step summaries stay in a 600px column, while diagrams, code blocks, tables, diffs, and tool cards break out to the right up to 760px or 960px.

## Top Bar

The [top bar](#ui:top-bar) stays single-line across every view (left to right):

- **[Sessions button](#ui:sessions-toggle)** (`<Icon name="panel-left" />`) — toggles the sessions drawer (`⌘B` / `Ctrl+B`). When closed, a corner dot signals background sessions needing attention (priority: warning for permission/input, red for error, accent for unread reply).
- **[BotDepot button](#ui:brand-button)** — returns to the Start screen (`/`).
- **Offline badge** (`<Icon name="wifi-off" tone="error" />`) — appears beside the logo only while reconnecting to the server.
- **[Session title](#ui:session-title), agent name, and directory** — shown in the center when viewing a session. Click the title to rename it inline (`Enter` saves, `Esc` cancels). Every session has a unique name, its title in `@name` form ("Attach reconnect" is `@attach-reconnect`); a new session whose title is taken gets a number. While a session is in a team chat its name stays fixed: the title shows a lock, and renaming works again once it leaves the team. Paths under the host's home directory display as `~/…`; hover for the full path. A session in a team chat shows a [team chat pill](#ui:team-chat): `with @name` for the guests it invited and `guest of @name` for the chats it joined, each with a status icon while that agent works, waits, reconnects, or has ended. Click a name to open that session. When a linked agent ends, comes back, or is deleted, a notice in the timeline says so, and prompts or messages to an agent that is not running are refused with the reason.
- **[Attention pill](#ui:attention-pill)** (`<Icon name="shield-question" tone="warning" />`) — appears on the right whenever another session is waiting for permission or user input (`N needs permission`); clicking jumps straight to the first waiting session.
- **[Cost chip](#ui:cost-chip)** (`<Icon name="coins" />`) — shows the session's cost so far in the agent's unit (such as USD or credits) when reported.
- **[Context gauge](#ui:context-gauge)** (`<Icon name="gauge" />`) — small fill bar and percentage of the context window used; turns warning-colored at ≥80%. Hover for token counts (`used` of `size`).
- **[Tool steps toggle](#ui:steps-toggle)** — cycles how work steps appear across turns: **folded** (`<Icon name="list-chevrons-up-down" />`) → **steps** (`<Icon name="list-tree" />`, thoughts and narration) → **tool cards** (`<Icon name="list-chevrons-down-up" />`, expanded tool calls). The browser keeps the choice; the Settings page sets the default, and changing it there resets the choice.
- **[Quit / Delete button](#ui:session-action)** (`<Icon name="power" />` / `<Icon name="trash-2" />`) — ends a live agent (keeping its transcript) or deletes a stopped session, after confirming in a small popover under the button (Esc or a click outside cancels).
- **[Settings button](#ui:settings-button)** (`<Icon name="settings" />`) — opens the Settings page (`/settings`).

## Sessions Drawer

Open the [Sessions drawer](#ui:sessions-drawer) with the top-left button or `⌘B` / `Ctrl+B` (`Esc` closes it).

- Sessions can be grouped by **recent activity** (day buckets) or **directory** (alphabetical, foldable), with per-session switch, copy/fork (when supported), terminate, delete, and bulk clear-ended actions. Sessions in a team chat show `with @name` or `guest of @name` in the accent color, with a team icon, in their metadata line; clicking any guest session opens its private 1-on-1 timeline.
- **Status icons** (use `<Icon ... />` inline when explaining them so the user sees the real icons and colors):
  - **Running** — `<Icon name="loader-circle" tone="accent" spin />` (agent is working on a turn).
  - **Idle** — `<Icon name="circle-check" tone="success" />` (ready); turns `<Icon name="circle-check" tone="accent" />` when there is an **unread** finished reply until you open the session.
  - **Needs permission** — `<Icon name="shield-question" tone="warning" />` (waiting for tool approval).
  - **Needs input** — `<Icon name="circle-help" tone="accent" />` (waiting on an elicitation/form response).
  - **Reconnecting** — `<Icon name="wifi-off" tone="warning" />` (agent transport dropped and is reconnecting).
  - **Connecting / Ended** — `<Icon name="circle-dashed" tone="muted" />` (starting up, or exited with transcript kept).
  - **Error** — `<Icon name="circle-x" tone="error" />` (session failed).
- **Hover detail card** — hovering a session row shows:
  - Status icon, label, and time since last update (`… ago`).
  - Session title and a snippet of the last user prompt.
  - Agent name (with active model, if any), `~/…` working directory, and host + OS (when sessions span multiple hosts).
  - Stats: prompt count, tool call count, cost (if reported), and context window % with fill bar (warning color above 80%, plus token counts when known).
  - Footer: start time, duration (`running for …` or `lasted …`), and session ID.
- You can also use browser Back and Forward history navigation to move between visited sessions, the Start screen, and Settings.

## Start Screen

Click the [BotDepot button](#ui:brand-button) to open the Start screen (`/`):

- **Launch an agent** — choose a configured agent and working directory (with recent directory suggestions and path completion that matches names the same way as `@` mentions) to start a local session, when `launch.enabled` is on.
- **Recent sessions** — jump back into active sessions or continue ended ones (when the agent supports session restore).
- **Attach manually** — copy the `botdepot attach` command (including `--connect` and `--auth` when needed) to connect a CLI agent from any terminal or remote host.

## Conversation Timeline

The [timeline](#ui:timeline) renders turns in order:

- **User prompts** appear as neutral raised bubbles aligned to the right edge of the frame. Hovering a prompt or reply reveals its timestamp and Copy button (plus whole-reply **Quote** when guests are linked, and Rewind on host replies when supported by the agent). Prompts forwarded into a guest session show a muted `From you in <session>` link at the top of the bubble.
- **Assistant replies** stream as Markdown + MDX, supporting syntax-highlighted code blocks, diffs, `<Diagram>` with interactive `<Step>` walkthroughs, artifacts (images, videos, audio, and files the agent submitted), `<Excerpt>` inline file snippets, `<FileTree>`, `<Columns>`, and GitHub alerts. When a session has linked guests (or messages from another session), a guest's message to you shows a quiet sender line (`@reviewer › you`); hover the name to see its agent, click it to open its session. Messages between agents appear the same way on both sides, as an outlined box on the left with a sender line (`@coder › @reviewer`) and rendered Markdown. The receiving agent's work on a message follows below it. In the sender's timeline, any text after the box is the agent's own note in that session.
- **Quoting** — select text in the timeline, click a diagram element, or click **Quote** below a reply (when guests are linked) to attach it as a reference chip in the prompt.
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

- **Compact mode** — start typing anywhere outside a text field to focus the prompt and send without expanding the Dock. While a draft waits and focus is on the page, `Backspace` and `Delete` edit it and `Enter` sends it.
- **Expanded mode** — click the [Composer](#ui:composer), press `⌘J` / `Ctrl+J`, or attach a reference to expand the full Dock. Click the chevron in the Composer's top-right corner or press `⌘J` / `Ctrl+J` to minimize it again (`Esc` only leaves the prompt); a click elsewhere on the page leaves it open (your draft stays in the compact bar when it minimizes).
- **Composer features:**
  - **`@` mentions** — `@` opens completion; the path is sent as plain text, not attached.
    - At the start of a prompt (or after another leading `@name`), linked guests appear in a **Guests** section above workspace files, and a quiet route hint (`To @name · Agent`) appears in the composer footer. Prompts starting with `@name` go straight to that guest without waiting on the host agent. The host agent is not woken, but it reads the prompt and the guest's answer to you as context with your next prompt, so you can follow up with "do what @reviewer suggested".
    - Lists the session's directory; type `dir/` to go deeper, or start with `/`, `~/`, or `../` to leave it.
    - Matches names by prefix first, then anywhere, then by letters in order (`yap` finds `yet-another-app`).
    - **Recent** shows paths you picked from this menu and sent before, from any directory on the same host (stored in this browser).
    - `Tab` completes the selected row or the shared prefix; `Enter` inserts the selected or first row.
  - Type `/` at the start of a prompt for slash commands: `/invite @name` links another live session as a guest under its own name (with session completion after `/invite `), `/uninvite @name` removes a guest, `/clear` starts a new conversation, and `/compact` summarizes when the agent supports it.
  - Drag-and-drop or paste files/images when the agent accepts attachments.
  - **Model, Mode, and Session settings pickers:**
    - **[Model picker](#ui:model-picker)** (`<Icon name="sparkles" />`) shows the active model (and any model-tuning settings like effort, speed, or thinking) in a searchable, grouped list; if tuning settings appear below the list, selecting a model keeps the menu open so you can adjust them next.
    - **[Mode picker](#ui:mode-picker)** (`<Icon name="shield" />`) switches agent modes from a searchable list and closes on selection.
    - **[Session settings](#ui:session-settings)** (`<Icon name="sliders-horizontal" />`) opens a popover for any other agent-specific options (such as autopilot or auto-approve).
    - Hovering or arrowing through choices shows descriptions in the footer. Picking a choice applies to the current session; clicking its pin icon (`<Icon name="pin" />`) saves (or clears) it as the default for new sessions with that agent.
  - While the agent is running, sending queues a follow-up prompt; use `⌘+Enter` / `Ctrl+Enter` to steer immediately when the agent supports steering.
- **Ended sessions** — when an agent ends or fails, a one-line card takes the composer's place in the [Dock](#ui:dock), whether it is expanded or compact: **Session ended**, **Session failed**, or **No agent yet** for a copy, with the agent and directory. When this browser may launch the agent, **Launch** (or **Try again**) starts it on the server host to continue the same conversation; its arrow menu also offers **Copy terminal command**, which copies the `botdepot attach --continue <id>` command and shows it. Otherwise the card shows that command to run on the session's host.
- **[Plan bar](#ui:plan-bar)** — appears above the composer inside the expanded Dock whenever the agent publishes a task plan, showing the current step, progress, and a toggle that shows all steps.

## File Viewer

Clicking any workspace file link (such as `[app.tsx](src/web/app.tsx#L10-L20)`) or an excerpt's open button opens the side-by-side [File viewer](#ui:file-viewer):

- Displays syntax-highlighted files scrolled to the linked line range, or inline diffs from tool edits.
- Markdown and HTML files open as a rendered preview; switch to the highlighted text with **Source**. HTML previews show the page's own inline styles but run no scripts and load no external images, fonts, or stylesheets.
- Drag the left edge to resize, expand it to full width, or press `Esc` to close.
