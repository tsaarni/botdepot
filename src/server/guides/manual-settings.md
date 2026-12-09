---
title: BotDepot Settings, Attach & Security
summary: Configuring the listener, TLS, authentication, agents, remote `botdepot attach`, and security boundaries.
---

# Settings, Configuration & Remote Attach

Open [Settings](#ui:settings-button) from the [More menu](#ui:session-action) in the [top bar](#ui:top-bar) (or visit `/settings`) to configure BotDepot. Press `⌘S` / `Ctrl+S` to save, or Discard to drop unsaved edits.

## Settings Page Sections

- **Agents** — enable or disable launching from the UI (`launch.enabled`, default `true`), and add, edit, or reorder (by drag or keyboard) configured agents (`agents.<id>` in `config.yaml`).
- **Artifacts** — choose how connected agents submit diagrams and files (**MCP** or **CLI**) and toggle the automatic agent instructions (`prompts.instructions.enabled`). **Customize** the agent instructions to edit a copy of BotDepot's (`prompts.instructions.template`); your copy replaces it for new sessions, and **Reset to default** removes it. Lines between `{{#mcp}}` and `{{/mcp}}`, or `{{#cli}}` and `{{/cli}}`, apply only to that tool channel. **CLI** needs `botdepot` on the agent's `PATH`; `npx botdepot serve` and `npx botdepot attach` add it for the agents they start.
- **Team chat** — limits per host chat, counted from your last prompt there: **Agent posts** (`teamChat.limits.posts`, default `16`; posts that wake an agent, posts to you do not count) and **Minutes** (`teamChat.limits.minutes`, default `30`). When one is reached, agents' posts to each other fail and the chat shows a notice until you send a prompt. `0` turns a limit off.
- **Web UI** — choose **Color scheme** (System, Light, or Dark), **Work steps** (default fold mode: folded, steps, or tool cards), and **Line editing** (**Readline** for `Ctrl+A/E/K/W`… terminal bindings, or **Browser** to leave `Ctrl` chords to the browser).
- **Remote access** — configure the listener address, TLS mode/certificates, and authentication token.

## Files & Directories

BotDepot keeps configuration and state in two directories. The live section of the `manual` guide shows the paths this server uses.

**Config directory**, resolved in priority order: `--config-dir <dir>` server flag, `BOTDEPOT_CONFIG_DIR`, `$XDG_CONFIG_HOME/botdepot`, default `~/.config/botdepot`.

| File | Contents |
|---|---|
| `config.yaml` | Settings page values: listener, TLS, auth token, agents, tool channel, instructions, team chat limits, and web UI preferences. Read at startup and written when the settings page saves. |
| `auth.json` | Auto-generated server token (`0600`), used when `auth.token` is not set. |
| `tls/cert.pem`, `tls/key.pem` | Auto-generated ECDSA P-256 certificate and key (`0600`), used for HTTPS when `listen.tls` is not set. |
| `server.json` | Discovery file (`0600`) with the active URL, token, and certificate fingerprint. Written while the server runs and removed when it stops. |

A client attaching an agent looks for `server.json` in `.botdepot/server.json` in its working directory or any parent directory first, then in the config directory.

**State directory**, resolved in priority order: `BOTDEPOT_STATE_DIR`, `$XDG_STATE_HOME/botdepot`, default `~/.local/state/botdepot`.

| Path | Contents |
|---|---|
| `sessions/<session-id>/session.jsonl` | Append-only session transcript, used to restore the session list and timeline after a restart. |
| `sessions/<session-id>/artifacts/` | One JSON file per submitted diagram or other artifact, and a `.data` copy of each submitted file. |
| `sessions/<session-id>/attachments/` | Images and files attached to prompts. |
| `agent-preferences.json` | Per-agent default model and option values pinned in the session pickers. |

Deleting a session removes its `sessions/<session-id>/` directory. Files and directories are created with owner-only permissions.

## Listener & TLS

BotDepot serves a single listener, configured in priority order:

1. `--listen <host[:port]>` CLI flag
2. `BOTDEPOT_LISTEN` environment variable
3. `listen.address` in `config.yaml`
4. Default: `127.0.0.1:5173`

- **Plain HTTP/WS (`listen.insecure: true`)** is the default for local loopback use. Serving plain HTTP on a non-loopback address logs a warning because tokens travel unencrypted.
- **HTTPS/WSS (`listen.insecure: false`)** uses either custom `listen.tls.cert` / `listen.tls.key` files or an auto-generated persisted ECDSA P-256 certificate (`tls/cert.pem`, `tls/key.pem`, mode `0600`).

## Authentication & Discovery

- The server token comes from `auth.token` in `config.yaml` or is auto-generated and saved in `auth.json` (`0600`).
- `server.json` (`0600`) stores the active URL, token, and TLS certificate SHA-256 fingerprint so local `botdepot attach` works without flags.

## Launching vs. Attaching Agents

- **Launching from the UI:** Controlled by `launch.enabled` (default `true`). Built-in and custom agents in `config.yaml` (`agents.<id>`) appear in the Start screen's agent list (reached via the [BotDepot button](#ui:brand-button)), each with its logo. The selected agent is the one both the launch form and the attach command start.
- **Attaching locally:** In any project directory, run `npx botdepot@<version> attach -- <agent-command>` with the server's version, as the start page shows it. It reads `server.json` automatically. To resume an ended session, run `attach --continue [session-id] -- <agent-command>` (omitting the ID resumes the newest ended session).
- **Attaching from another machine:** Copy the attach command from the Start screen:
  - Over HTTPS: `attach --connect https://<host>:<port> --auth <token>.<fingerprint> -- <agent-command>`. The CLI verifies the server's SHA-256 certificate fingerprint before sending the bearer token.
  - Over plain HTTP: `attach --connect http://<host>:<port> --auth <token> -- <agent-command>`. The CLI warns if the host is not loopback.

## Security Model

- **No web login:** Anyone who can open the web UI can prompt agents, which run commands as the user running the agent on its host. Only bind to a non-loopback address on a trusted network (such as a VPN or Tailscale).
- **DNS-rebinding & Origin checks:** Browser-facing routes validate `Host` and `Origin` (loopback listeners accept only loopback hostnames; network listeners require same-origin requests).
- **Workspace file access:** File links and excerpts resolve against `session.cwd` on the session's host, with the permissions of the user running that agent.
