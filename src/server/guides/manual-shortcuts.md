---
title: BotDepot Keyboard Shortcuts
summary: Complete reference of keyboard shortcuts across navigation, composer, readline editing, permission cards, and settings.
---

# Keyboard Shortcuts

Shortcuts adapt to the browser platform: `⌘` on macOS, `Ctrl` on Linux and Windows.

## Global & Navigation

| Shortcut | Action |
|---|---|
| `⌘B` / `Ctrl+B` | Toggle the [Sessions drawer](#ui:sessions-drawer) |
| `⌘J` / `Ctrl+J` | Expand or minimize the [Dock](#ui:dock) |
| `Alt+Up` / `Alt+Down` | Step to the previous or next prompt in the [timeline](#ui:timeline) (outside text fields) |
| `PageUp` / `PageDown` | Scroll the [timeline](#ui:timeline) by a page, also from the prompt |
| `Home` / `End`, arrows, `Space` | Scroll the [timeline](#ui:timeline) when focus is on the page, as after `Esc` leaves the prompt |
| Browser Back / Forward | Navigate between previously visited sessions, the Start screen, and Settings |
| `Esc` | Close the Sessions drawer, File viewer, or popovers; with none of those open and focus outside text fields, stop the running turn |
| Any printable key (except Space) | Focus the [Composer](#ui:composer) directly when not in a text field or overlay (`Space` still scrolls the timeline) |

## Composer

| Shortcut | Action |
|---|---|
| `Enter` | Send prompt (or queue it while the agent is running) |
| `Shift+Enter` | Insert a newline |
| `⌘+Enter` / `Ctrl+Enter` | Steer a running turn immediately (when the agent supports steering) |
| `Up` / `Down` | Cycle through prompt history (at the first/last line of the input) |
| `@` | Open file mention completion: recent files, then workspace files |
| `/` | Open slash command completion (at the start of the prompt) |
| `Esc` | Close completion menu, or leave the prompt (a second `Esc` stops the running turn and returns to the prompt, where `Up` recalls the stopped prompt) |

## Readline Line Editing (in text fields)

Enabled by default; switch **Line editing** to **Browser** in Settings → Web UI to leave `Ctrl` chords to the browser.

| Shortcut | Action |
|---|---|
| `Ctrl+A` / `Ctrl+E` | Move to start / end of line |
| `Ctrl+B` / `Ctrl+F` | Move back / forward one character |
| `Alt+B` / `Alt+F` | Move back / forward one word (Linux/Windows) |
| `Ctrl+D` / `Ctrl+H` | Delete character forward / backward |
| `Ctrl+K` / `Ctrl+U` | Kill to end / start of line |
| `Ctrl+W` / `Option+Backspace` / `Alt+Backspace` | Kill word backward |
| `Alt+D` | Kill word forward (Linux/Windows) |
| `Ctrl+Y` | Yank (paste) last killed text |
| `Ctrl+T` | Transpose characters |

## Permission Cards & Settings

| Shortcut | Action |
|---|---|
| `Enter` | Approve the primary option on the first open permission card (when focus is not inside a control or overlay) |
| `Esc` | Reject / cancel the first open permission card (when focus is not inside a control or overlay) |
| `⌘S` / `Ctrl+S` | Save changes on the Settings page |
