---
title: BotDepot Settings, Attach & Security
summary: Configuring the listener, TLS, authentication, agents, remote `botdepot attach`, and security boundaries.
---

# Settings, Configuration & Remote Attach

Open [Settings](#ui:settings-button) from the [More menu](#ui:session-action) in the [top bar](#ui:top-bar) (or visit `/settings`) to configure BotDepot. Press `⌘S` / `Ctrl+S` to save, or Discard to drop unsaved edits.

## Settings Page Sections

- **Agents** — enable or disable launching from the UI (`launch.enabled`, default `true`), and add, edit, or reorder (by drag or keyboard) configured agents (`agents.<id>` in `config.yaml`).
- **Artifacts** — choose how connected agents submit diagrams and files (**MCP tools** or **Shell commands**) and toggle **Send agent instructions** (`prompts.instructions.enabled`). The **Agent instructions** box shows BotDepot's own instructions for the chosen channel, read-only; **Show all** unfolds them. Text in **Your additions** (`prompts.instructions.additions`, empty by default) is sent after them at the start of each new session. **Shell commands** needs `botdepot` on the agent's `PATH`; `npx botdepot serve` and `npx botdepot attach` add it for the agents they start. With **MCP tools**, a session shows a warning after a turn if the agent did not load BotDepot's MCP tools; switch to **Shell commands** for such agents and start a new session.
- **Team chat** — limits per host chat, counted from your last prompt there: **Agent posts** (`teamChat.limits.posts`, default `16`; posts that wake an agent, posts to you do not count) and **Minutes** (`teamChat.limits.minutes`, default `120`). When one is reached, agents' posts to each other fail and the chat shows a notice until you send a prompt. `0` turns a limit off.
- **Web UI** — choose **Color scheme** (System, Light, or Dark), **Text field keys** (**Readline** for `Ctrl+A/E/K/W`… terminal bindings, or **Browser** to leave `Ctrl` chords to the browser), and **Work steps** (default fold mode: folded, steps, or tool cards).
- **Remote access** — configure the listener address, TLS mode/certificates, and authentication token.

## Files & Directories

The live section of the `manual` guide shows the directories this server uses. Files are created owner-only (`0600`, directories `0700`).

**Config directory:** `--config-dir <dir>`, else `BOTDEPOT_CONFIG_DIR`, else `$XDG_CONFIG_HOME/botdepot` (default `~/.config/botdepot`).

| File | Content | Lifetime |
|---|---|---|
| `config.yaml` | Your settings, edited in Settings or by hand, including `auth.token`. | Created on first start, when the server generates `auth.token`. Changed only by you or a Settings save. |
| `tls/cert.pem`, `tls/key.pem` | Self-signed ECDSA P-384 certificate (valid ten years) and its key. | Created the first time the server starts with HTTPS (`listen.insecure: false`) and no `listen.tls` files. Kept until you delete `tls/`. |
| `server.json` | URL, token, certificate fingerprint (HTTPS only), and process ID of the running server. Local `attach` and agent tools read it to connect. | Written at every start, removed at stop. A crashed server can leave it behind until the next start. |

`config.yaml` and `tls/` are the only sources; `server.json` is a copy the server makes for local clients. Edit `config.yaml`, never `server.json`.

**State directory:** `BOTDEPOT_STATE_DIR`, else `$XDG_STATE_HOME/botdepot` (default `~/.local/state/botdepot`).

| Path | Contents |
|---|---|
| `sessions/<id>/session.jsonl` | Session transcript, which restores the session after a restart. |
| `sessions/<id>/conversations/` | Earlier conversations `/clear` set aside, one log and summary each. |
| `sessions/<id>/artifacts/` | Submitted diagrams and files. |
| `sessions/<id>/attachments/` | Files attached to prompts. |
| `agent-preferences.json` | Per-agent defaults pinned in the session pickers. |
| `host-id` | On a machine running `attach`: its host ID, generated when the OS has none. |

Deleting a session removes `sessions/<id>/`.

**Browser:** `localStorage` keeps drafts, read state, the sessions drawer's sort and folding, fold and wrap choices, the file viewer width, and the Start screen tab. `sessionStorage` keeps each tab's place in every session.

**Finding the server:** `attach` and the `botdepot` tool commands use the first of:

1. `--connect` and `--auth` (or `BOTDEPOT_CONNECT` and `BOTDEPOT_AUTH`), without reading any file.
2. `server.json` in the config directory (`--config-dir`, `BOTDEPOT_CONFIG_DIR`, or the default).

`attach` passes the server it found to the agent it starts, so the agent's tool commands reach the same server.

**Rotating credentials:** the token and the certificate rotate separately. Restart the server after either:

- **Token:** click the refresh button next to **Auth token** in Settings and save, or type your own of 6 to 128 letters and digits. Clearing the field makes the server generate one at the next start. The certificate stays. Every browser is logged out and needs the new login link.
- **Certificate:** delete `tls/`. The token stays.

Local clients pick up the change from `server.json`; remote agents need the new attach command from the Start screen.

## Permission Rules

`permissions.allow` in `config.yaml` lists MCP tools BotDepot allows without showing you the permission prompt. Each entry is `tool: server/name`, where `*` matches any characters within the server or tool name:

```yaml
permissions:
  allow:
    - tool: mcpuppet/*
    - tool: github/get_*
```

- A matching request is answered with the agent's "allow once" option, so the agent remembers nothing.
- Only requests the agent sends are covered: tools the agent runs without asking never reach BotDepot.
- The agent must name the tool's MCP server; for an agent that does not, every prompt shows (guide `manual-agents`).
- Rules are edited by hand (not on the Settings page) and apply to sessions started afterwards.

## Listener & TLS

BotDepot serves a single listener, configured in priority order:

1. `--listen <host[:port]>` CLI flag
2. `BOTDEPOT_LISTEN` environment variable
3. `listen.address` in `config.yaml`
4. Default: `127.0.0.1:5173`

- **Plain HTTP/WS (`listen.insecure: true`)** is the default for local loopback use. Serving plain HTTP on a non-loopback address logs a warning because tokens travel unencrypted. Browsers also give such a page no clipboard access, so its copy buttons are disabled.
- **HTTPS/WSS (`listen.insecure: false`)** uses either custom `listen.tls.cert` / `listen.tls.key` files or the generated certificate in the config directory.

## Authentication

The server token is `auth.token` in `config.yaml`: 6 to 128 letters and digits. A short token is easier to type but easier to guess; the generated one has 43. The server does not limit login tries, so Settings warns about a token under 16 characters. Agents and `botdepot attach` send it as a bearer token.

**Web login:** at startup the server prints a login link with the token, such as `http://127.0.0.1:5173/?token=…`. Opening it sets a login cookie and loads the same page without the token in the address. The cookie lasts 400 days, so each browser needs the link once. Without the cookie, the web UI shows a page that asks for the link, with the same addresses the startup log prints. There is no logout; rotate the token to log out every browser.

## Launching vs. Attaching Agents

- **Launching from the UI:** Controlled by `launch.enabled` (default `true`). Built-in and custom agents in `config.yaml` (`agents.<id>`) appear in the Start screen's agent list (reached via the [BotDepot button](#ui:brand-button)), each with its logo. The selected agent is the one both the launch form and the attach command start.
- **Attaching locally:** In any project directory, run `npx botdepot@<version> attach -- <agent-command>` with the server's version, as the start page shows it. It finds the server as described in **Files & Directories**. To resume an ended session, run `attach --continue [session-id] -- <agent-command>` (omitting the ID resumes the newest ended session).
- **Attaching from another machine:** Copy the attach command from the Start screen:
  - Over HTTPS: `attach --connect https://<host>:<port> --auth <token>.<fingerprint> -- <agent-command>`. The CLI verifies the server's SHA-256 certificate fingerprint before sending the bearer token.
  - Over plain HTTP: `attach --connect http://<host>:<port> --auth <token> -- <agent-command>`. The CLI warns if the host is not loopback.

## Security Model

- **Web login:** The web UI and its API need the login cookie, which only the token link sets. A logged-in browser can prompt agents, which run commands as the user running the agent on its host.
- **Login cookie:** It holds a value derived from the token, not the token. It is `HttpOnly` and `SameSite=Lax`, and `Secure` over HTTPS. Browsers send a cookie to every port of a host, so any other web server you open on the same host name receives it and can use it on BotDepot. Over plain HTTP on a network address, the cookie and the token travel unencrypted; serve HTTPS or bind only to a trusted network (such as a VPN or Tailscale).
- **Content-Security-Policy:** `botdepot serve` tells the browser to run only BotDepot's own scripts, to send requests only to BotDepot and the npm registry (for the update check), and to refuse embedding BotDepot in other sites. Images in replies still load from any site.
- **HTML previews and animations:** An HTML file in the file viewer, and an animation in a reply or an `.mdx` file, runs its scripts in a sandbox that cannot act on BotDepot. From the network it can load only scripts, styles, and fonts from jsDelivr, unpkg, and cdnjs, which then see your IP address. Chrome and other Chromium browsers from version 152 also block WebRTC and navigation to other sites there; in other browsers a page may still send out what it holds. A page can show anything, so do not type secrets into one. A submitted HTML page opens in its own tab and may also connect to `https:` sites.
- **DNS-rebinding & Origin checks:** Browser-facing routes validate `Host` and `Origin` (loopback listeners accept only loopback hostnames; network listeners require same-origin requests).
- **Workspace file access:** File links and excerpts resolve against `session.cwd` on the session's host, with the permissions of the user running that agent.
