---
title: BotDepot User Manual
summary: Overview of BotDepot features, sub-guides (UI, shortcuts, settings), and `#ui:<spot>` links to highlight parts of the interface.
---

# BotDepot User Manual

BotDepot is a local web UI for ACP-compatible CLI coding agents with streaming Markdown/MDX replies, interactive diagrams, a side-by-side file viewer, multi-agent group chat via invited guests, and session management.

## Manual Sub-Guides

Read the matching sub-guide before answering detailed questions:

- `manual-ui` — Top bar, sessions drawer, start screen, conversation timeline, turn rail, dock, composer, plan bar, and file viewer.
- `manual-shortcuts` — All keyboard shortcuts (global navigation, composer, readline editing, agent requests, settings).
- `manual-settings` — Settings page, `config.yaml`, config and state file locations, permission rules, launching vs. attaching local or remote agents, TLS/auth, and security boundaries.

For conceptual questions (architecture, session lifecycle, or how remote attach authenticates), you can also draw a diagram (read guide `diagram`).

## Highlighting Parts of the UI

When explaining where something lives in the interface, link to it with `#ui:<spot>` (for example, `[the Dock](#ui:dock)` or `[Sessions drawer](#ui:sessions-drawer)`).

- **Hovering or focusing** the link softly outlines the control in place (without opening collapsed chrome).
- **Clicking** the link flashes a spotlight ring around it and, for collapsed chrome like the Dock or Sessions drawer, opens it so the user can see it immediately.

Available UI spot IDs:

| Spot ID | Highlights |
|---|---|
| `#ui:top-bar` | The slim single-line top bar |
| `#ui:sessions-toggle` | The sessions drawer button (with unread/permission signal dot) |
| `#ui:brand-button` | The BotDepot home button (returns to the start screen) |
| `#ui:session-title` | The active session title (click to rename) |
| `#ui:attention-pill` | The background permission/input attention pill in the top bar |
| `#ui:team-chat` | The team chat pill (`Team · @name` / `Guest in @name`) in the top bar |
| `#ui:cost-chip` | The session cost indicator in the top bar |
| `#ui:context-gauge` | The context window meter in the top bar |
| `#ui:steps-toggle` | The tool-steps fold/expand toggle in the top bar |
| `#ui:session-action` | The `⋯` More menu in the top bar |
| `#ui:export-markdown` | Export Markdown inside the `⋯` More menu (opens the menu on click) |
| `#ui:settings-button` | Settings inside the `⋯` More menu (opens the menu on click) |
| `#ui:about-button` | About BotDepot inside the `⋯` More menu (opens the menu on click) |
| `#ui:session-terminate` | Quit agent / Delete session inside the `⋯` More menu (opens the menu on click) |
| `#ui:sessions-drawer` | The foldable Sessions drawer (opens on click) |
| `#ui:timeline` | The conversation timeline |
| `#ui:turn-rail` | The vertical turn scrubber rail in the timeline's right margin |
| `#ui:dock` | The bottom Dock (expands on click) |
| `#ui:composer` | The prompt composer inside the Dock (expands the Dock on click) |
| `#ui:model-picker` | The Model selector and tuning settings (expands the Dock on click) |
| `#ui:mode-picker` | The Mode selector (expands the Dock on click) |
| `#ui:session-settings` | The Session settings button in the composer (expands the Dock on click) |
| `#ui:plan-bar` | The agent task plan bar inside the expanded Dock |
| `#ui:request-card` | The agent's waiting permission request or question in the Dock (outlines the Dock when none waits) |
| `#ui:file-viewer` | The side-by-side File Viewer drawer (outlines the right-side pane where it opens if closed) |

Use only spot IDs from this table. For views that are not currently on screen (like the Settings page or Start screen), link to their entry control (`#ui:settings-button` or `#ui:brand-button`) instead of claiming to open them directly.
