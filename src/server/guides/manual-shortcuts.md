---
title: BotDepot Keyboard Shortcuts
summary: Complete reference of keyboard shortcuts across navigation, composer, readline editing, agent requests, and settings.
---

# Keyboard shortcuts

Shortcuts adapt to the browser platform: `⌘` on macOS, `Ctrl` on Linux and Windows.

## Global and navigation

| Shortcut | Action |
|---|---|
| `⌘⇧E` / `Ctrl+Shift+E` | Toggle the [Sessions drawer](#ui:sessions-drawer) |
| `⌘J` / `Ctrl+J` | Expand or minimize the [Dock](#ui:dock) |
| Browser Back / Forward | Navigate between previously visited sessions, the Start screen, and Settings |
| Mouse back / forward buttons over the file viewer | Move through the places opened in the viewer |
| `Esc` | Close the Sessions drawer, File viewer, or popovers (in the File viewer, clear a selection, then leave full width, first); with none of those open and focus outside text fields, stop the running turn |
| `Q` | Quote the lines, text, or diagram element selected in the [File viewer](#ui:file-viewer) into the prompt, outside text fields |
| `↑` / `↓`, `Home` / `End` | Move between items in an open menu, such as `⋯` or **More**; a menu starts on its first item, and `Tab` closes it |
| Any printable key (except Space) | Focus the [Composer](#ui:composer) directly when not in a text field or overlay (`Space` still scrolls the timeline) |
| `⌘V` / `Ctrl+V` | Paste text or attachments into the [Composer](#ui:composer) from anywhere on the page outside text fields |

## Composer

| Shortcut | Action |
|---|---|
| `Enter` | Send prompt (or queue it while the agent is running) |
| `Shift+Enter` | Insert a newline (and continue bullet or numbered lists) |
| `⌘Enter` / `Ctrl+Enter` | Steer a running turn immediately (when the agent supports steering and the message does not target a `@guest`) |
| `Up` / `Down` | Recall the last queued prompt for editing when the input is empty, or cycle through the session's prompt history (which `/clear` and rewind keep; it holds BotDepot-run commands too, except `/clear`) at the first/last line |
| `Tab` after `@` | Complete a team chat guest's `@name`; several matches open a menu |
| `Tab` after a word | Complete a file or directory name, relative to the session directory or after `~/` or `/`; several matches open a menu |
| `/` | Open slash command completion (at the start of the prompt) |
| `Esc` | Close completion menu, or leave the prompt (a second `Esc` stops the running turn and returns to the prompt, where `Up` recalls the stopped prompt) |

## Composer navigation

| Action | Linux / Windows | macOS |
|---|---|---|
| Move to start / end of line | `Home` / `End` | `⌘←` / `⌘→`, `Home` / `End` (`fn+←` / `fn+→`) |
| Select to start / end of line | `Shift+Home` / `Shift+End` | `⇧⌘←` / `⇧⌘→` |
| Move to start / end of prompt | `Ctrl+Home` / `Ctrl+End` | `⌘↑` / `⌘↓` |
| Select to start / end of prompt | `Ctrl+Shift+Home` / `Ctrl+Shift+End` | `⇧⌘↑` / `⇧⌘↓` |

## Timeline navigation

| Action | Linux / Windows | macOS |
|---|---|---|
| Scroll a page, from the composer | `PageUp` / `PageDown` | `PageUp` / `PageDown` (`fn+↑` / `fn+↓`) |
| Jump to start / end, from the composer | `Esc`, then `Home` / `End` | `Esc`, then `Home` / `End` (`fn+←` / `fn+→`) |
| Scroll, with focus on the page | `Home` / `End`, arrows, `Space` / `Shift+Space`, `PageUp` / `PageDown` | Same, with `fn` for `Home` / `End` / `PageUp` / `PageDown` |
| Previous / next prompt, with focus on the page | `Alt+↑` / `Alt+↓` | `⌥↑` / `⌥↓` |
| Back to the composer | Type any character | Type any character |
| Previous / next link of a file walkthrough, outside the composer | `←` / `→` | `←` / `→` |
| Previous / next step of a diagram or animation, after a click in it | `←` / `→` | `←` / `→` |
| End a file walkthrough | `Esc` | `Esc` |

## Readline line editing (in text fields)

Enabled by default; switch **Text field keys** to **Browser** in Settings → Web UI to leave `Ctrl` chords to the browser.

| Shortcut | Action |
|---|---|
| `Ctrl+A` / `Ctrl+E` | Move to start / end of line |
| `Ctrl+B` / `Ctrl+F` | Move back / forward one character |
| `Alt+B` / `Alt+F` | Move back / forward one word (Linux/Windows; use `Option+Left` / `Option+Right` on macOS) |
| `Ctrl+D` / `Ctrl+H` | Delete character forward / backward |
| `Ctrl+K` / `Ctrl+U` | Kill to end / start of line |
| `Ctrl+W` / `Option+Backspace` / `Alt+Backspace` | Kill word backward |
| `Alt+D` | Kill word forward (Linux/Windows) |
| `Ctrl+Y` | Yank (paste) last killed text |
| `Ctrl+T` | Transpose characters |
| `Ctrl+P` / `Ctrl+N` | Previous / next prompt from history, at the first / last line of the composer (like `↑` / `↓`) |

## Requests and settings

The request card in the Dock takes these keys while it waits, unless focus is in the composer, another field, or an open menu or dialog.

| Shortcut | Action |
|---|---|
| `Enter` | Permission: allow once. Question with choices: answer with the highlighted choice |
| `Esc` | Permission: reject. Question: skip (outside form text fields) |
| `1`–`9` | Question with choices: answer with that choice |
| `↑` / `↓` | Question with choices: move the highlight |
| `⌘Enter` / `Ctrl+Enter` | Question form: answer (also from inside its fields) |
| `Enter` | Ended session: launch its agent again, when this browser may launch it |
| `⌘S` / `Ctrl+S` | Save changes on the Settings page |
