# BotDepot Design

A local web UI for ACP-compatible CLI coding agents. It renders streaming agent responses from Markdown and MDX into rich HTML in React, with structured diagramming vendored from `yapparatus`.

## Goals

- **Agent-agnostic via ACP**: Work with any CLI coding agent that speaks the Agent Client Protocol (ACP) over stdio.
- **Rich visual output**: Render prose, code, diffs, tool calls, math, and interactive diagrams (`<Diagram>` + `<Step>`) using MDX and `yapparatus`'s diagram engine.
- **Simple, explicit local lifecycle**: Run a single local Vite server explicitly (no hidden background daemons). A thin CLI launcher discovers the server from a config file and streams raw ACP traffic to it.
- **Exact terminal semantics**: Each attached agent process runs in the user's terminal, inheriting its exact `cwd`, shell environment (`direnv`, `PATH`, tokens), and `Ctrl+C` lifecycle.
- **Optional launch from the browser**: The server can also start a configured agent itself on its own host, in a directory picked in the web UI (see [Launching from the web UI](#launching-from-the-web-ui)).

## System Architecture

```
Terminal A (repo-1)                      Terminal B (repo-2)
  botdepot attach -- agy acp                  botdepot attach -- kiro-cli acp --agent-engine v3
    ├── reads server.json                    ├── reads server.json
    ├── spawns ACP agent (stdio)             ├── spawns ACP agent (stdio)
    └── pipes raw NDJSON <-> WS              └── pipes raw NDJSON <-> WS
                 \                                    /
                  v                                  v
        +----------------------------------------------------------+
        |  Vite + Node Server (pnpm dev / botdepot serve)          |
        |  Writes ~/.config/botdepot/server.json                   |
        |                                                          |
        |  • /ws/agent   Raw ACP stream -> @agentclientprotocol    |
        |  • /ws/ui      Multiplexed session events -> Browser     |
        |  • /api/*      Artifacts, snapshots & workspace files    |
        |  • Compiler    @mdx-js/mdx + vendored yapparatus         |
        |  • Store       Per-session directories in ~/.local/state/|
        +----------------------------------------------------------+
                                   ^
                                   | WebSocket + HTTP
                          Browser (React SPA)
                          http://127.0.0.1:5173/s/<sessionId>
```

### 1. Explicit Vite Server

The user starts the server explicitly (`pnpm dev` during development or `botdepot serve`). It serves **one listener** (`src/server/listener.ts`) for the web UI, agents, and MCP: `--listen <host[:port]>` > `BOTDEPOT_LISTEN` > `listen.address` in `<configDir>/config.yaml` > `127.0.0.1:5173`.

- **Plain HTTP by default** (`listen.insecure: true`): no certificate warnings, and on loopback nothing leaves the host. On a network address the token and all traffic are unencrypted, so startup logs a warning and the CLI warns on attach.
- **HTTPS** with `listen.insecure: false`: user-configured `listen.tls: { cert, key }` or an auto-generated persisted ECDSA P-256 cert (`tls/{cert,key}.pem`, `0600`). The browser shows a warning for a generated certificate; the CLI pins its SHA-256 fingerprint.
- The token is `auth.token` or persisted in `auth.json` (`0600`), so connect strings stay valid across restarts. It is letters and digits only (`TOKEN_RE`; a generated one is 43 characters, 256 bits), so it reads and selects as one word; `--auth` is the token alone over HTTP, or the token, a `.`, and the base64url certificate fingerprint over HTTPS. A persisted token of another form is replaced; `--rotate-credentials` (or `BOTDEPOT_ROTATE_CREDENTIALS=1` with `pnpm dev`) regenerates the generated token and certificate without editing `config.yaml`.
- **No web UI login.** Anyone who can open the web UI can prompt agents, which run commands as the server's user. Every browser gets the same rights, wherever it connects from: the settings page, and launching agents while `launch.enabled` is on (the default). An earlier design gave loopback peers more rights than other machines, but without a login it protected little (a remote browser could already prompt agents), hid Settings from a browser on the same host that used a LAN address, and treated every request behind a local reverse proxy as local. The settings page states the exposure above the listener fields.
- One design was rejected: a loopback HTTP listener plus a second HTTPS listener for the network. It kept the local browser free of certificate warnings, but needed two ports, two ways to attach, and two copies of the listener setup. With plain HTTP as the default, the common case has no warning, and TLS is one switch.
- `pnpm dev`: the Vite plugin's `config` hook sets Vite's own `server.host`, `port`, and `https` from the listener, so dev and `botdepot serve` behave the same.

- Vite's `configureServer` mounts the backend: WebSocket upgrade handlers (`/ws/agent`, `/ws/ui`), HTTP API (`/api/*`), ACP session manager, and the MDX/artifact compiler.
- On listen, the server writes a discovery file with `0600` permissions using XDG paths:
  - Default discovery path: `$XDG_CONFIG_HOME/botdepot/server.json` (defaults to `~/.config/botdepot/server.json`)
  - Optional override: `.botdepot/server.json` in a project directory (or via `--config-dir` / `BOTDEPOT_CONFIG_DIR`)
- Session transcripts and snapshots are stored separately from config under XDG state:
  - Default state path: `$XDG_STATE_HOME/botdepot/sessions/` (defaults to `~/.local/state/botdepot/sessions/`)
- On clean shutdown (`SIGINT`/`SIGTERM`), the server removes `server.json`.
- Because Shiki, `fontkit` font metrics, and Lucide icon sets live on the server, they are loaded once and shared across all sessions.

#### Discovery file format (`server.json`)

```json
{
  "url": "http://127.0.0.1:5173",
  "token": "<43 random letters and digits>",
  "fingerprint": "<sha-256 of the certificate, only when url is https>",
  "pid": 12345
}
```

For a wildcard address (`0.0.0.0`, `::`) the URL uses the loopback address.

### 2. Thin CLI Launcher

The CLI (`botdepot attach -- <command> [args...]`) is runnable from **any directory** and contains no ACP SDK, no JSON-RPC parsing, and no rendering logic.

- **Distribution & execution**: Built as a standalone, zero-dependency JS binary (`dist/cli.js` with `#!/usr/bin/env node` — avoiding Node's restriction against type-stripping `.ts` files inside `node_modules`). Works via `pnpm add -g link:.` during local development (`botdepot attach -- agy acp`) or via `npx botdepot` / `pnpm dlx botdepot` without a global install. Published to the npm registry as `botdepot` (`npm install -g botdepot`); `prepack` builds `dist/` before `npm publish`, so the package ships prebuilt and runs no install scripts. Installing from a git URL is not supported: `npm install -g github:...` runs the git dependency's `prepare` install in global mode, so its devDependencies never reach the build. `dependencies` hold only what `dist/server.js` loads at runtime (including the fontsource stylesheets and Lucide icon set it resolves from disk); the web bundle's packages (React, StyleX) are devDependencies.
- **Shared thin REST client**: The CLI package includes a small zero-dependency REST client module that handles `server.json` discovery, auth token headers, and `/api/*` requests. The same client backs both the CLI subcommands (e.g., `botdepot submit <kind> <id>`) and the dynamic stdio MCP shim.

#### Example ACP agent commands

What each target agent supports over ACP is recorded per agent in `docs/acp-capabilities-<agent>.md` (`agy`, `kiro`, `claude-code`, `pi`); see [Agent compatibility](#agent-compatibility).

| Agent | Command | Notes |
|---|---|---|
| **Antigravity CLI** | `botdepot attach -- agy acp` | Built-in ACP subcommand. |
| **Claude Code** | `botdepot attach -- npx @agentclientprotocol/claude-agent-acp` | Claude Code uses the `@agentclientprotocol/claude-agent-acp` adapter (formerly `@zed-industries/claude-code-acp`); install globally to run `botdepot attach -- claude-agent-acp`. |
| **Kiro CLI** | `KIRO_TRUST_CLASSIFIER_MODE=enforce botdepot attach -- kiro-cli acp --agent-engine v3` | Built-in subcommand; also supports `--auth-method` and `--login`. Force the V3 engine: the legacy v2 engine replaces standard slash commands with its own `_kiro.dev/commands/*` methods. Until `kiro-cli login` (or `KIRO_API_KEY`), the CLI answers `initialize` with a stub and rejects every other method. |
| **Pi** | `botdepot attach -- npx -y @openma/pi-acp` | Runs Pi in-process through Pi's SDK and maps ACP `mcpServers` to Pi's MCP extension. The other adapter, `pi-acp` (spawns `pi --mode rpc`), supports only list, load (text-only replay), and delete. |
| **Mock agent** | `botdepot attach -- node tests/mock-agent/mock-agent.ts` | Built-in test agent with fixed replies; see [Mock agent](#mock-agent). |

#### Mock agent

`tests/mock-agent/mock-agent.ts` is the one test agent, for browser tests and for trying the UI by hand. Its replies are fixed and its long turns wait for events, not timers, so a test never races the agent and a run looks the same every time.

- **Fixed plans**: `planTurn` (`tests/mock-agent/turn-plans.ts`, pure and unit-tested) maps a prompt and its turn number to steps: title, thought, message, tool call, permission, plan, usage, wait for a steer, tick until Stop, exit, fail. Plain text gets an echo naming the turn and speed; the orientation BotDepot prepends is stripped first.
- **Commands**, offered in the slash menu: `/help`, `/forever` (ticks once a second until Stop, answering steers), `/until-steered` (waits for one steer, answers it, finishes), `/long N`, `/tools N` (a thought, then reads, a search, an edit with a diff, a command, and a failure, with a narration line every three calls), `/permission [always]`, `/plan N`, `/usage P`, `/diff`, `/markdown`, `/title T`, `/error`, `/crash`. A steer is answered between steps as `Steered: **text**`.
- **Speed is the model**: *Instant* (tests), *Realistic*, *Slow*, switched in the model picker. An *Effort* option (`thought_level`) shows with the model and an *Approve tools* option (no category) in the composer's session settings; neither changes the turn plans.
- **Capabilities**: the mock imitates no agent (`node tests/mock-agent/mock-agent.ts --help` lists its flags). Behavior flags set what it does, and by default its `initialize` advertises just that: `--steer steering|steer|prompt|none` picks how a message reaches a running turn (`_session/steering`, advertised by `_meta.steering`; `_session/steer`; a second `session/prompt`; or not at all), and `--restore resume|load|none` the session capability. `--set <path>=<value>` (repeatable; JSON value, `null` removes) then changes any field of the `initialize` response, so a test can send the capability shape an `AgentProfile` matches: `--steer steer --set agentCapabilities._meta.kiro={}` reaches the `_session/steer` route, `--steer prompt --set agentCapabilities._meta.antigravity.systemPrompt.append=true` the concurrent-prompt route. `--hang-init` and `--fail-init` produce the `connecting` and `error` statuses.
- **Presets**: `pnpm mock-agent <preset>` (`scripts/mock-agent.ts`, library in `tests/mock-agent/presets.ts`) attaches detached mock agents to the running `pnpm dev` (mock agent flags go after `--`), drives them through `/ws/ui` as the browser does, and prints their URLs: `blank`, `steering` (a turn running until Stop with two prompts queued), `permission`, `long-session` (`--turns`, default 40), and `statuses` (one session per status). `pnpm mock-agent clean` stops them and deletes their sessions; it reads the record in `.cache/mock-agent/`. Browser tests use the same `attachMockAgent` and `UiClient`.

#### `attach` lifecycle

1. **Resolve server**: If `--connect` and `--auth` (or `BOTDEPOT_CONNECT` and `BOTDEPOT_AUTH`) are provided, use them without reading `server.json`: `https://<host>:<port>` with `<token>.<fp>` connects over fingerprint-pinned TLS, `http://<host>:<port>` with the bare `<token>` over plain HTTP (with a warning unless the host is loopback). Otherwise walk up from `process.cwd()` looking for `.botdepot/server.json`, then fall back to `$XDG_CONFIG_HOME/botdepot/server.json` (`~/.config/botdepot/server.json`); its URL, token, and fingerprint give the same connection target (`connectionFromServerConfig` in `src/protocol/connect.ts`), so both ways share one transport. If missing or unreachable, exit with a clear message telling the user to start the server.
2. **Connect & register**: Open a WebSocket to `${wsUrl}/ws/agent` (using Node 22+'s built-in `WebSocket`) authenticated with `Authorization: Bearer <token>` on the HTTP upgrade request, and send a single JSON handshake message:
   ```json
   {
     "type": "attach",
     "hostId": "<machine-id-or-platform-uuid>",
     "hostname": "workstation",
     "os": "macos",
     "cwd": "/Users/me/project",
     "pid": 23456,
     "title": "API refactor",
     "hostCommand": "/opt/homebrew/bin/node",
     "hostArgs": ["/path/to/botdepot", "attach", "--", "claude-agent-acp"],
     "agentCommand": "claude-agent-acp",
     "agentArgs": []
   }
   ```
3. **Receive session URL**: The server replies with:
   ```json
   {
     "type": "attached",
     "sessionId": "a8f3k2",
     "url": "http://127.0.0.1:5173/s/a8f3k2"
   }
   ```
   The CLI prints the URL to `stderr` (and optionally opens the browser with `--open`).
4. **Spawn, wire & signal ready**: The CLI spawns `<command> [args...]` with `stdio: ["pipe", "pipe", "inherit"]` in the current shell environment and `cwd` (injecting `BOTDEPOT_SESSION_ID`—and `BOTDEPOT_CONFIG_DIR` if overridden—so child tools or fallback CLI subcommands know the active session automatically), wires its pipes, and sends `{ "type": "ready" }`. Waiting for `ready` guarantees the server does not send ACP `initialize` before the launcher's `stdin` listener is attached. From this point on, the CLI blindly relays raw chunks:
   - `agent.stdout` chunks -> WebSocket text frames (`ndJsonStream` handles arbitrary chunk boundaries on the server)
   - WebSocket text frames -> `agent.stdin`
5. **Reconnect & teardown**: On transient WebSocket disconnects (e.g. laptop sleep or Wi-Fi switch), the CLI keeps the ACP agent child process alive, buffers outgoing `stdout` frames with `seq`/`ack`, and automatically reconnects using `{ "type": "resume", "sessionId", "lastReceivedSeq" }` (replaying unacknowledged frames and re-opening `/ws/host`) while the UI shows `reconnecting`. On `Ctrl+C` (`SIGINT`), agent exit, or a normal close (`1000`), the CLI kills the child process and closes the sockets, and the server marks the session as `ended` while keeping the transcript readable in the browser.
6. **Continue an ended session**: `botdepot attach --continue <session-id> -- <agent>` (or `--continue` alone for the newest ended session on this host in the same `cwd` with the same agent command) sends `continue: { sessionId? }` in the handshake. The server reuses the ended session's id, timeline, artifacts, and title, so the URL, `BOTDEPOT_SESSION_ID`, and the MCP shim's session header stay the same; it refuses (WebSocket close `4409` with the reason) when the session is unknown, still attached, from another directory, or from another agent command. The adapter reopens the agent's own session, whose id the log keeps as an `acp_session` record: `session/resume` when `sessionCapabilities.resume` is advertised, else `session/load` with `_meta.kiro: { noReplay: true, requireExisting: true }` (Kiro extensions: skip the replay, and fail on an unknown id instead of creating an empty session) and every replayed update dropped, because BotDepot already has the transcript. If the agent cannot reopen it, the adapter starts a `session/new` and the timeline gets a warning notice; otherwise an info notice says the conversation continued. The orientation is not sent again to a reopened session. The last config values (`config` record) are then set again, model first, because agents such as `agy` return their default model on load; prompts sent meanwhile queue. An ended session's composer is replaced by a `ContinuePanel` (`src/web/chat/continue-panel.tsx`) built like the start screen's New session section: a quiet uppercase status heading with an icon (ended, failed, or a copy with no agent yet), then the same "On the server host" / "From a terminal" tabs, sharing the start screen's remembered choice (`src/web/start-method.ts`). The server tab shows the session's agent and fixed directory with a Launch button when the agent can be launched (see [Launching from the web UI](#launching-from-the-web-ui)); the terminal tab, or the panel alone when it cannot, shows the exact `botdepot attach --continue` command to copy.

#### Launching from the web UI

The server can start an agent itself, as an alternative to `attach`. One agent process serves one BotDepot session, as with `attach`, so a crash or stop affects only that session.

1. **Agents**: `resolveAgentCommands` (`src/server/agent-commands.ts`) lists only the agents in `config.yaml` `agents`, in file order, and the first is preselected. The start screen reads top-down: the brand row (the wordmark is the page's `h1`, with a Settings button), *Recent sessions* when there are any, then *New session*. A session starts one way or the other, so *New session* is two tabs (`Tabs`, `src/web/controls/tabs.tsx`: underlined tabs, tab roles, arrow keys) with one panel shown; the browser remembers the last tab in `localStorage`. *On the server host* ("The server starts the agent on *host*") holds the launch form (agent and directory, with small sentence-case field labels so they do not read as section headings); with no agents configured, a tip that links to the settings page takes its place. While `launch.enabled` is off there are no tabs, only the terminal panel. *From a terminal* (`AttachPanel`, `src/web/chat/attach-panel.tsx`) shows the `botdepot attach` command for the selected agent, after the built-in agent's `env` (`LaunchAgent.attachEnv`; never the entry's own `env`) (a placeholder when none is configured), under small nested tabs (the same `Tabs`, `size="small"`): *This machine* finds the server through `server.json` (the note names the file, `ConnectInfo.discoveryFile`), and *Connect string* adds `--connect` and `--auth` with the token and, over HTTPS, the fingerprint, one line per URL the listener can be reached at (`server.info` `connectInfo`). The note says when the server listens on loopback only, and warns when plain HTTP serves a network address. The commands come from `attachCommand` (`src/web/attach-command.ts`, pure). The start screen does not advertise the mock agent. Each `agents.<id>` entry sets `name`, `command`, `args`, `env`. A built-in id (`claude`, `kiro`, `agy`, `pi`, the commands in the table above) fills in the fields the entry does not set, so `claude: {}` is enough; any other id needs `name` and `command`. An entry's `env` replaces the built-in's (Kiro's sets `KIRO_TRUST_CLASSIFIER_MODE=enforce` for the "Approve for me" option) and is merged over the server's environment; the settings page shows the built-in values as placeholders. `~` in `command` and `args` is the home directory. The key is the agent's id; `name` is only shown.
2. **Who may launch**: every browser, while `launch.enabled` is on (the default; a switch in the settings page's Agents section). The switch applies when saved: `server.info` carries `launch: { agents, hostname }` only while it is on, and `session.launch`, `session.continue`, and `/api/dirs` refuse while it is off.
3. **Directory completion**: `GET /api/dirs?path=<dir>` (absolute or `~`-relative, same UI checks as the file routes plus `allowLaunch`) returns the subdirectory names of `<dir>` on the server host. The browser lists each parent directory once per page view and completes locally as the user types (`src/web/path-completion.ts`, see [Text fields: line editing and completion](#text-fields-line-editing-and-completion)): the matches show in the completion menu and as ghost text, Tab completes the chosen match, the only match, or the common prefix, arrow keys pick a match, and Enter fills the chosen match or launches. Dot directories show only after a typed `.`. Above the subdirectories the menu offers **recent directories** (`recentDirs` in `src/web/recent-dirs.ts`): the distinct `cwd`s of known sessions whose `hostname` is the server host's (`server.info` `launch.hostname`), newest first, matched by substring until the input has a `/` and by prefix after it. Picking one fills its `displayCwd` and a `/`. Until the user edits it, the field holds the newest recent directory the same way, or `~/` when there is none. Completion is not confined: an agent started there can read anything the server user can.
4. **Start**: `session.launch { requestId, agentId, cwd }` creates a `Session` whose host is the server (`hostname`, `os`, `homeDir` of the server, no `hostId`) and answers only the asking browser with `session.launched { requestId, sessionId }`, which opens it, or `launch.failed { requestId, error }` for an unknown agent, a relative path, or a missing directory. `Session.launch` runs the agent through `ProcessAgentTransport` (`src/server/process-transport.ts`) in its own process group with the server's environment, the agent's `env`, and `BOTDEPOT_SESSION_ID`. The MCP bridge is the server's own CLI entry. Workspace files open through `LocalFileProvider` (the server's file system, relative to `cwd`) instead of `/ws/host`.
5. **End**: when the process exits the session ends as an attached one does; a failed start, a non-zero exit code, or a crash signal adds an error notice with the last stderr lines. Deleting the session or stopping the server sends SIGTERM to the process group, then SIGKILL after 3 s; a process `exit` hook kills any agent still running. An ended session, or a copy waiting for its first agent, can be launched again from its composer when its command and arguments exactly match a configured agent (`matchingAgent`, `src/web/matching-agent.ts`) and the browser may launch: `session.continue { requestId, sessionId }` makes the server check the same match itself, so a command an attached session recorded never runs on the server unless it is configured, then continue the session in its `cwd` like `attach --continue` (same id, timeline, and ACP session; a copy forks its source). `botdepot attach --continue` from the same directory works as well.

#### Settings page

The web UI edits `config.yaml` on a settings page (`/settings`, `SettingsPage` in `src/web/chat/settings-page.tsx`), opened from the gear button in the top bar or the start screen. The fields are written out by hand, one per setting, rather than generated from the Zod schema. The page follows common settings-page practice: a few sections ordered from most to least used, each a heading, a one-line description, and a bordered panel (`SettingsSection`); inside a panel each setting is one row (`SettingsField`) with its name and a description on the left and its control on the right: a `Toggle` switch for on/off, `Segmented` for a few named values, `TextInput` for text. The description of a choice is the chosen value's, always shown, never only on hover, so the page does not move under the pointer.

- **Agents**: the launch switch, then the agents as compact rows (`AgentList`, `src/web/chat/agent-list.tsx`): name, a "built in" tag, and the command line with built-in fallbacks. A grip reorders a row by dragging (tracked on `window`, since moving the row in the DOM drops pointer capture) or with ↑/↓ while focused (`moveItem` in `settings-draft.ts`). Edit opens one agent's fields under its row (id, name, command, arguments, environment); adding another agent opens its fields, adding a built-in one does not. For a built-in id, empty fields show the built-in values they fall back to.
- **Diagrams**: orientation and the tools channel.
- **Web UI**: `ui.colorScheme`, `ui.lineEditing`, and `ui.workSteps`.
- **Remote access**: listen address, HTTPS (the inverse of `listen.insecure`; the certificate and key rows show only while it is on), and the auth token. Above the panel a red alert says no login is supported yet, so anyone on this machine, or on the network when the address is not loopback (`isLoopbackAddress`, the same hosts as the server's `isLoopbackHost`), can run commands as the user running the server; after a save that needs a restart, a note says so.

There is one Save: a bar at the bottom of the window appears while the draft differs from the saved settings (or a save failed), with Discard and Save. Text on the settings page and start screen is kept to one short line per point. Arguments are one shell-like line and environment is one `NAME=value` per line; `src/web/settings-draft.ts` (pure) converts between this form and the wire `Settings`.

1. **API**: `GET /api/settings` returns `SettingsResponse` (`settings` as written in the file, the built-in agents, `displayPath`, `restartNeeded`); `PUT /api/settings` with a `Settings` body validates it (duplicate ids, `appConfigSchema`, `resolveAgentCommands`) and answers `400 { error }` without touching the file, or saves and answers like `GET`.
2. **Saving** (`src/server/settings-file.ts`): the file is read as a YAML document and only the sections whose values changed are replaced, so comments in the others stay. A section back at its default is removed. The file is written with `0600`, since it can hold the auth token.
3. **Applying**: agents, the launch switch, orientation, tools, and `ui` apply at once: the server reloads the config, resolves the agents again, and sends `server.info` to every browser, so launch forms update without a reload. Sessions already running keep the orientation they started with. Listener and auth settings apply only on restart; `restartNeeded` is set while the saved ones differ from those the server started with, and the page says so.
4. **Who may edit**: every browser, with the same UI checks as other JSON routes. The settings page's alert says what that means on a network address.

`ResumableAgentTransport` and `ProcessAgentTransport` implement one `AgentTransport` interface (`src/server/agent-transport.ts`), so the ACP adapter and `Session` do not know how the agent runs.

### 3. Server-Side Session & ACP Adapter

All ACP protocol logic lives on the server using `@agentclientprotocol/sdk/unstable` (with its `zod` peer dependency). The `/unstable` entry point is the same API, but it validates messages against the unstable schema, so unstable updates such as `cursor_update` reach the client instead of being dropped; the stable entry point's union has no catch-all. The logic is separated into two clean layers so future ACP versions (e.g. ACP v2) and per-agent capabilities plug in without changing the UI, server, or store:

- **Protocol-agnostic `Session` (`src/server/session.ts`)**: owns timeline items, `queuedPrompts`, per-session `artifacts`, progressive MDX compilation, `session.jsonl` persistence, permission parking/auto-approval, and `/ws/ui` broadcasts.
- **Versioned `AgentAdapter` (`src/server/agent-adapter.ts`)**:
  - A `connectAcpAgent(ws, ...)` factory runs the initial `initialize` handshake, detects negotiated `protocolVersion` and agent capabilities, and returns the matching adapter (`AcpV1Adapter` today; `AcpV2Adapter` when CLI agents adopt ACP v2).
  - **Telling agents apart**: the adapter settles every agent difference once, at `initialize`, in two layers. *How* (server only): for each feature the adapter picks one route, from standard ACP capabilities first (`sessionCapabilities.resume`, `loadSession`, `mcpCapabilities`), then advertised `_meta` extensions (`_meta.steering.supported`), then the agent's extension for vendor extensions and behavior an agent supports without advertising it. *What* (sent to the browser): `AgentFeatures` (`canSteer`, `canRestore`, `canCompact`) holds only `can<Verb>` flags for actions the user takes, and the UI shows or hides those controls by them. Features that are only data (usage, plans, commands, permission scopes, auto-approved tool calls) need no flag: the UI renders them when they arrive. A new feature adds a route in the adapter or a hook in the extension, and a flag if the user acts on it; `Session` and `src/web/` keep no agent-specific branches.
  - **Agent extensions**: an `AgentExtension` (`src/server/agent-extension.ts`; one module per agent: `kiro-extension.ts`, `antigravity-extension.ts`, `pi-extension.ts`; registry and generic fallback in `agent-extensions.ts`) turns an agent's vendor extensions (`_meta.<vendor>`, `_<vendor>/*` methods) into BotDepot's own events and types. It matches on the `initialize` capability shape (`agentCapabilities._meta.kiro`, `_meta.antigravity`, `_meta.pi`), not the agent name, and each fact cites its `docs/acp-capabilities-<agent>.md` section. `open(init, conn)` returns per-connection `AgentHooks` at fixed seams: orientation delivery, `session/load` `_meta` for reopening, the steer route and whether delivery is reported (`reportsSteerDelivery`), `session/fork` params (`forkParams`, for agents that fork by message id), `compact`, translating a `session/update` (`sessionUpdate`, ahead of standard handling), tool-call `_meta` (`toolCall`), and permission request fields and response `_meta` (`permissionPrompt`, `permissionResponseMeta`). An absent hook, or one that returns `undefined`, leaves standard ACP handling in place; a seam is added only when a feature needs it. Opt-ins an agent reads from `clientCapabilities._meta` must go out in `initialize`, before the agent is known, so each extension declares its `clientMeta` and BotDepot sends all of them merged; agents ignore `_meta` keys they do not know. An extension declares only the opt-ins its hooks handle.
  - Emits normalized `AgentEvent`s and explicit turn lifecycle signals (`onTurnState("running" | "idle")`) via typed callbacks.
- **Turn lifecycle, queueing & steering**:
  - `Session` never assumes `await adapter.sendPrompt()` means the turn finished — it drains `queuedPrompts` only on `onTurnState("idle")`.
  - In **ACP v1** (`AcpV1Adapter`), `session/prompt` blocks until turn end, so the adapter counts in-flight `session/prompt` requests for the current session and emits `onTurnState("idle")` once the last one settles. User follow-ups submitted while busy (`running` or `waiting_permission`) are safely queued on the server (`queuedPrompts`), stack in order, and can be edited in the composer (click chip or press `↑` in an empty box).
  - In **future ACP v2** (`AcpV2Adapter`), `session/prompt` resolves as soon as the message is accepted and turn completion arrives via async `StateUpdate` notifications (`onTurnState("idle")`).
  - **Steering**: all four target agents accept a message during a running turn, each in its own way (see [Agent compatibility](#agent-compatibility)). The adapter picks one `SteerRoute`: `_session/steering` with `idleBehavior: "promptRequired"` when `initialize` advertises the top-level `_meta.steering.supported` (Claude Code, Pi); else the extension's route, `_session/steer` (Kiro) or a second `session/prompt` (agy). `features.canSteer` is true when there is a route. On agy, steering can supersede and resolve the earlier `session/prompt` while the steering request owns the rest of the turn, so `steer()` does not await it but still counts it among the session's in-flight prompts, ending the turn only once all in-flight prompts settle. `AgentAdapter.steer(text, attachments, steerId)` returns `"delivered"`, `"pending"` (when `hooks.reportsSteerDelivery` is set), or `"not_running"` when the turn ended first.
  - The user chooses per message. Enter queues while the agent works, the same on every agent. Each queued prompt has a **Steer** button (`prompt.steer`), and ⌘/Ctrl+Enter steers the draft directly (`prompt.send` with `steer: true`); both show only when `canSteer`. `Session.steerPrompt` steers only while a turn runs and no permission request waits (agy refuses it then; Claude Code holds it back anyway), and never a `/command`; otherwise the message is sent or queued as usual. `"not_running"` sends it as a normal prompt, and a refused steer queues it with a warning notice, so the text is never lost. No agent echoes a steered message, so `Session` closes the open assistant block and adds a `user_message` with `steered: "delivered" | "pending"` (also in the log, upserted by `id`). The timeline shows it as a user bubble marked "Steered" (`"delivered"`), "Steering…" (`"pending"`), or "Not delivered" (`"dropped"`, muted), and it starts its own view turn so the agent's reply to it groups under it.
  - **Steering delivery status**: Kiro (`steering_queued` / `steering_injected` / `steering_cleared` → `steer_status`) and Pi (`_meta.pi.event: "queue"` snapshots → `steer_queue`) report when buffered steers are injected or cleared. `Session` holds pending steer ids in send order, marks them `"delivered"` when injected or `"dropped"` when cleared (or when the turn ends or disconnects with steers still unread), and `replaySessionLog` normalizes any dangling `"pending"` record to `"dropped"`. Updates that arrive before `adapter.steer()` resolves are kept per steer and applied when it does; a shrinking Pi queue settles pending steers oldest first, then steers still in flight. A shrink counts as `"dropped"` only while a cancel of the running turn is in progress, so a shrink from Pi's own `/queue clear` still reads as delivered. Agents without delivery feedback (Claude Code, agy) record `"delivered"` immediately.
- **Stream adapter**: After completing the `attach` -> `attached` -> `ready` handshake on `/ws/agent`, `connectAcpAgent` wraps the WebSocket in a Web `ReadableStream` / `WritableStream` pair and passes it to `acp.ndJsonStream(writable, readable)`.
- **Session initialization**:
  1. Call `initialize` with minimal `clientCapabilities` (leaving file and terminal execution to the CLI agent's own tools initially).
  2. Call `session/new` with the `cwd` reported by the CLI launcher (or `session/load` when resuming).
- **Prompting & control**: Forward browser requests to `session/prompt`, `session/cancel`, `session/set_config_option` (generic model / thinking-level / mode selectors), and `session/set_mode` (fallback for agents that only expose `modes`).
- **Explicit defaults per agent**: `AgentPreferences` (`src/server/agent-preferences.ts`) keeps, in `$XDG_STATE_HOME/botdepot/agent-preferences.json`, the default config values the user explicitly pinned for each agent, keyed by `AgentAdapter.agentId`: ACP `agentInfo.name` (stable across versions and launch commands, unlike `title` or the command line), else the agent command. Picking a value in the UI (`config.set`) changes only the current session; pinning or clearing a choice (`config.default`) explicitly updates `agent-preferences.json` and syncs `SessionLiveState.configDefaults` across live sessions of that agent. A new session (no saved values of its own) applies the pinned defaults the way continue does, model first, skipping values the agent no longer offers. Continue, `/clear`, and rewind keep using the session's own last values. From the start of opening an ACP session until those values are applied, config updates show in the UI but are not persisted, because an agent may announce the new session's defaults first (Kiro sends `config_option_update` during `session/new`), and persisting them would replace the values about to be applied. There is no default in `config.yaml`: pinning inside the active session's pickers is the one way to choose.
- **Top-bar Quit agent**: While a live session is open, the top bar (`SessionHeader`) includes a **Quit agent** icon button (`power`) beside Settings with inline confirmation (`Quit <agent>? [Quit] [Cancel]`) so the user can end the agent process (`session.terminate`) without opening the sessions drawer or start screen.
- **Ordered event normalization**: Subscribe to `session/update` notifications synchronously so arrival order is strictly preserved before async MDX compilation. Normalized events include:
  - `agent_message_chunk` (assistant text)
  - `agent_thought_chunk` (collapsible reasoning)
  - `tool_call` / `tool_call_update` (status, arguments, diffs, terminal output, file locations)
  - `plan` (structured step checklists)
  - `session_info_update` (auto-generated session title for the sidebar)
  - `usage_update` (live context window `used` / `size`, and `cost`), merged into `UsageInfo` `{ context?: { share, used?, size? }, cost?: { amount, unit } }`; an extension can report the context as a share only (Kiro's `context_usage` percent) and the cost in the agent's unit (Kiro's credits)
  - `config_option_update` (updated model / thinking-level / mode options)
  - `available_commands_update` (slash commands for the composer's completion menu, with `input.hint` kept as `inputHint`)
  - `current_mode_update`
- **Permission prompts**: Handle incoming `session/request_permission` RPC requests by auto-approving calls to our own dynamic MCP server, and otherwise parking a Promise on the server, pushing a permission request event to connected UI clients, and resolving the RPC response when the user chooses Allow / Reject / Always Allow. When the agent offers places to remember an "always" answer (`PermissionRequest.scopes`: `session`, `workspace`, `user`; Kiro's `_meta.kiro.consent.scopes`), the card shows a "Remember “always” for" choice and `permission.respond` carries the `scope`, which the extension sends back (Kiro: `_meta.kiro.consent.scope`). A tool call the agent's own reviewer approved (Kiro's Approve for me) is marked `autoApproved` and shows a shield-check icon with an "Approved for you" label. (Phase 4 adds a configurable auto-approval policy engine—e.g., CEL expressions over `toolCall.kind`, `title`, `rawInput`, and `cwd`.)
- **Persistence**: Save each session in its own directory under `$XDG_STATE_HOME/botdepot/sessions/<sessionId>/`:
  - `session.jsonl` — append-only, flat, ACP-aligned JSONL log (no per-token streaming chunks). Live-only ACP events (`available_commands_update`, `current_mode_update`, etc.) are not persisted; config option values are kept only as their latest `config` record, for continuing the session.
  - `artifacts/<kind>-<id>.json` — one file per compiled artifact.
  - Refreshing the browser or revisiting `/s/<sessionId>` after the agent exits replays `session.jsonl` and loads its artifacts.

#### `session.jsonl` Record Types

| Record `type` | ACP Source / Concept | Key Fields | Notes |
|---|---|---|---|
| `session` | Session created | `id`, `cwd`, `command`, `args`, `ts` | Line 1 header, written once, whatever record comes first |
| `agent` | `initialize` (`agentInfo.title`, else `name`) | `agentName`, `ts` | Written each time an agent connects; the latest names the session |
| `user_message` | `session/prompt` (`user_message_chunk`) | `id`, `text`, `ts` | User prompt (without hidden orientation) |
| `agent_thought` | `agent_thought_chunk` | `id`, `text`, `ts` | Coalesced thought block |
| `agent_message` | `agent_message_chunk` | `id`, `text`, `ts` | Coalesced Markdown/MDX reply |
| `tool_call` | `tool_call` + `tool_call_update` | `id`, `toolCall`, `ts` | Merged final state; upserted by `id` |
| `session_info` | `session_info_update`, or a rename (`session.rename`, `--title` on continue) | `title`, `byUser?`, `ts` | Session title; once a record has `byUser`, the agent's titles no longer replace it |
| `usage` | `usage_update`, or an extension's usage | `usage` (`UsageInfo`), `ts` | Context window share and tokens, and the cost so far |
| `notice` | `notice` / JSON-RPC errors | `id`, `severity`, `message`, `ts` | Session or turn notice (`info`, `warning`, `error`) |
| `clear` | `/clear` (`session/new` + `session/close`) | `ts` | Replay drops every earlier item, rewind point, and the usage |
| `rewind_point` | `cursor_update` before a user message, open to `session/fork` | `itemId`, `point`, `ts` | Marks the prompt rewindable; `point` (ACP session id and cursor id) is the adapter's |
| `fork_source` | `session.copy` | `source` (`sourceSessionId`, `afterItemId?`, `point`), `ts` | A copy's first agent forks `point`; an `acp_session` record after it ends that |
| `rewind` | Rewind (`session/fork`) | `itemId`, `ts` | Replay drops that prompt, every later item, and the usage |
| `acp_session` | `session/new` / `session/resume` / `session/load` result | `acpSessionId`, `ts` | The agent's own session id; the latest one is reopened on continue |
| `config` | `config_option_update` / `session/set_config_option` | `values`, `ts` | Current config option values; reapplied on continue |

### 4. Intelligent Markdown -> MDX -> HTML Pipeline

CLI agents stream plain Markdown by default, and can emit MDX components (`<Diagram>`, `<Step>`, `<Chart>`, `<Columns>`, `<FileTree>`, etc.) when guided. Strict MDX parsing fails on half-streamed tags and on normal prose containing unescaped `<` or `{` (such as `Vec<T>` or `x < 5`). The pipeline handles both cases cleanly:

#### Progressive two-stage rendering

1. **While streaming (fast, forgiving, live settled blocks)**:
   - Incoming `agent_message_chunk` deltas are streamed immediately over `/ws/ui` to React.
   - The client splits the message into top-level blocks (fenced code blocks, JSX component blocks, paragraphs/lists/tables) and wraps settled messages and blocks in `React.memo` so only the active trailing block re-renders. A blank line ends a block unless a list is open and the next line is indented or starts another item, so tables, code, and paragraphs nested in a list item, and the items after them, stay in their list.
   - Incomplete blocks at the tail of the stream render immediately with a forgiving streaming Markdown renderer (e.g., `streamdown` / `remend` for unclosed bold/fences/links).
   - As soon as a `<Diagram id="..." />` (or other artifact tag) closes with `/>`, it renders immediately if the artifact is already in the session's Artifact Registry; if not yet submitted, it shows a compact "Waiting for diagram…" placeholder that updates live as soon as the artifact arrives (or an inline missing-artifact warning if still absent after the turn completes).
2. **On settled blocks / turn completion (per-block compiled MDX on server)**:
   - The server splits the message into top-level blocks (fenced code, `<Diagram id="..." />` / other known JSX component blocks, and prose blocks) and compiles each block independently with `@mdx-js/mdx` (`outputFormat: "function-body"`) through the remark/rehype pipeline:
     - `remark-gfm` (tables, task lists, strikethrough)
     - `remark-math` + `temml` (TeX math): `rehypeMath` renders math to MathML on the server, so the browser needs only Temml's stylesheet (`Temml-Local.css`) and a `math` component that puts display math in the text column. `remarkDollarPrices` applies Pandoc's rule to single-dollar spans: one that opens or closes on whitespace, or whose closing `$` precedes a digit, goes back to text, so "$5 and $10" stays prose. Inline math is `$…$` (or `$$…$$` within a line), display math `$$` on its own lines, which `splitMarkdownBlocks` keeps in one block. The streaming tail shows the TeX source until its block settles.
     - Shiki syntax highlighting (with diff/highlight line markers)
     - Workspace file link / `<Excerpt>` resolution (relative to the session's `cwd`; absolute and `~` paths reach outside it)
   - **Reference-only artifacts**: Diagrams are never compiled inline inside MDX (`draw={...}` is not supported in chat prose). All artifact compilation (`node:vm`, `fontkit`, Lucide icons) happens in one place: the server's Artifact Registry endpoint, giving the agent synchronous compile/retry diagnostics before referencing `<Diagram id="..." />`.
   - **Per-block resilient fallback**: If strict MDX compilation fails on a prose block (e.g., bare `Vec<T>` or `{a: 1}` outside backticks), the server retries **only that block** in plain Markdown mode (`format: "md"`). That way, unescaped generics in one paragraph never break a `<Diagram id="..." />` in another block, and settled blocks are cached instead of recompiled while the tail streams.
   - The server sends each compiled block's `function-body` JS string over `/ws/ui`.
   - The React client evaluates it in memory with `@mdx-js/mdx`'s `runSync(code, jsxRuntime)` and renders `<MDXContent components={components} />` inside an error boundary.
   - **Why `/ws/ui` + `runSync()` instead of Vite HMR**: Browsers never garbage-collect `import()`-ed ES modules from their internal Module Map (Vite HMR `?t=<timestamp>` updates accumulate until reload — see `vitejs/vite#14438`). Pushing compiled strings and artifact JSON over `/ws/ui` avoids extra HTTP module fetches, allows normal JS garbage collection when revisions or sessions change, and works identically in standalone production builds (`botdepot serve`) without running Vite dev mode.

#### Agent orientation (global config + extension delivery + MCP `instructions`)

- A Zod-validated `AppConfig` (`src/server/config.ts`, loaded from `<configDir>/config.yaml`) controls global policy such as `orientation.enabled` (default `true`) and `tools` (`mcp` or `cli`, default `mcp`; see [Per-Session Artifact Registry](#5-per-session-artifact-registry)). The settings page edits it, and the schema's doc comments describe each field.
- `orientationPrompt(tools)` (`src/server/guides.ts`) returns one of two fixed texts: the `mcp` one names `get_guide` and `draw_diagram`; the `cli` one names `botdepot guide` and `botdepot submit` for the agent's shell tool. The orientation is the only place that names them: the guides describe operations ("submit the diagram with an `id`…"), so one guide text serves both channels without templating. The orientation also lists the MDX components (`<Excerpt>`, `<FileTree>`, `<Columns>`, alerts, `<Icon>`) in one neutral line, without saying when to use them, because agents rarely fetch a guide before writing a reply; guide `mdx` holds the syntax details and links.
- The dynamic MCP server (`src/server/mcp.ts`) exposes the `mcp` orientation via MCP `InitializeResult.instructions` (when enabled) alongside self-describing tool schemas (`draw_diagram`, `get_guide`).
- The agent's extension (see Agent extensions above) sets how the orientation is delivered:
  - In `_meta` (`AgentHooks.orientationMeta(prompt, "new" | "load")`): the adapter adds it to `session/new`, and to `session/load` and `session/resume` when the hook returns one for `"load"` (merged with `reopenMeta`). The orientation then never enters the conversation.
    - **Native system-prompt append (`antigravity`)**: when `agentCapabilities._meta.antigravity.systemPrompt.append === true`, `session/new` sends `_meta.antigravity.systemPrompt.append` directly (verified live on `agy acp`: zero extra LLM turn, zero `/slash` command conflict).
    - **Client steering document (`kiro`)**: `_meta.kiro.steering: [{ name: "botdepot", inclusion: "always", content }]` on `session/new` and `session/load`. Kiro adds always-included steering to the system prompt but does not store client steering with the session, so every load sends it again. Kiro's `session/fork` ignores it and only stores the copy, so the adapter loads the fork next (`loadAfterFork`), as Kiro's own client does. Before this, the orientation went into the first prompt, and Kiro briefly titled each new session with its first line.
  - **First non-slash prompt (`generic`)**: prepends `ORIENTATION_PROMPT` inside `AcpV1Adapter.sendPrompt` on the first prompt that does not start with `/`.

### 5. Per-Session Artifact Registry

Compiled visual artifacts—starting with `yapparatus` diagrams and extensible to future server-compiled types (charts, structured tables, interactive widgets, etc.)—are stored in a session-scoped registry keyed by `(kind, id)`, rather than as one-off static blobs inside a single message:

```ts
interface ArtifactEntry {
  kind: "diagram" | string;
  id: string;
  caption?: string;
  rev: number;
  source: string;
  compiled?: unknown; // e.g. CompiledDiagram (SVG data, diagnostics); preserved on failed edits
  diagnostics: Diagnostic[];
  error?: { rev: number; diagnostics: Diagnostic[] }; // set when a newer attempt fails
  updatedAt: number;
}

artifacts: Map<string, ArtifactEntry> // key: `${kind}:${id}`, e.g. "diagram:request-flow"
```

- **Reference-by-ID in chat**: The agent writes normal Markdown/MDX chat responses containing references like `<Diagram id="request-flow" />`. React resolves each reference from the session's artifact registry and renders it in place.
- **The id names the figure**: A figure's card holds only the drawing (with its legend, steps, and diagnostics). Above it on the page ground sits the id read as a title in the UI font (`request-flow` → `Request flow`, `figureTitle` in `src/web/figure-title.ts`), and below it the caption in muted text within the text column's width, so a figure does not read as another tool widget. An agent gives no separate title, and prose names a figure by it. The `diagram` guide asks for a short id unique in the session, because resubmitting an id replaces that figure in every reply that references it: that is how an agent changes a figure later, without placing the reference again (allowed, but it shows the figure twice), and a new figure takes a new id. The title row names the revision only from 2 on (`Revision 3`), and a failed newer attempt as `Revision 4 failed` with a warning icon while the working revision stays on screen.
- **In-place redrawing without full-page re-renders**: Artifacts live in a per-key React store (`useSyncExternalStore` keyed by `${kind}:${id}`), separate from the timeline array. When a new revision arrives under the same `id`, **only** that `<Diagram id="request-flow" />` re-renders in place.
- **No blanking on broken attempts**: If a newer attempt fails (`ok: false`), `compiled` stays untouched and `error` records the failed revision's diagnostics. The UI keeps showing the working diagram dimmed with the new diagnostics beneath it (matching `yapparatus`'s `lastValid` behavior).
- **Per-artifact disk storage**: Each artifact is persisted in its own file under `$XDG_STATE_HOME/botdepot/sessions/<sessionId>/artifacts/<kind>-<id>.json`. This keeps `session.jsonl` purely append-only and compact even in long chats.
- **Unified REST API**: All submission paths `PUT` to `/api/sessions/:sessionId/artifacts/:kind/:id` (e.g., `/api/sessions/:sessionId/artifacts/diagram/request-flow`), which compiles the source on the server, stores the revision in the session registry, broadcasts an update to `/ws/ui`, and returns synchronous `{ ok, rev, diagnostics, ... }` feedback so the agent can fix errors and re-submit.
- **Primary submission channel — Server-Side MCP (`POST /api/mcp`) + Zero-Config `session/new` Attachment**:
  - All MCP logic (`initialize`, `tools/list`, `tools/call`, schemas, validation) lives on the **server** at a fixed endpoint `POST /api/mcp`, scoped to a session via the `X-Botdepot-Session: <sessionId>` header (and authenticated with `Authorization: Bearer <token>`).
  - This single server handler supports all three ACP MCP transports without duplicating tool logic:
    - **Streamable HTTP (`type: "http"`)**: when an agent advertises `mcpCapabilities.http`, `session/new` points directly to `POST /api/mcp` with `Authorization` + `X-Botdepot-Session` headers (no child process).
    - **Stdio (`botdepot mcp`)**: universal fallback for agents without HTTP MCP (such as `agy acp`). `botdepot mcp` is a ~30-line dumb stdio-to-HTTP bridge that reads each JSON-RPC line from `stdin`, `POST`s it verbatim to `/api/mcp`, and writes the JSON-RPC response line to `stdout`.
    - **In-band MCP-over-ACP (`type: "acp"`)**: future support can invoke the exact same server-side MCP handler in memory.
  - Exposes typed, self-describing tools so the agent automatically knows what it can submit without shell-quoting TypeScript or cluttering user prompts:
    - `draw_diagram({ id, source, caption? })`: compiles and stores the diagram artifact (backing the same internal handler as `PUT /api/sessions/:sessionId/artifacts/diagram/:id`) and returns synchronous compiler errors/warnings + `<Diagram id="..." />` reference.
    - `get_guide({ topic? })`: calls the same internal handler as `GET /api/guides/:topic` (or `GET /api/guides` to list topics) and returns concise syntax and manual guides on demand (`diagram`, which points to `diagram-sequences`, `diagram-structures`, and `diagram-trees` for those forms; `mdx`; and `manual`, which points to `manual-ui`, `manual-shortcuts`, and `manual-settings`). Each guide is a Markdown file, `src/server/guides/<topic>.md`, whose file name is its topic and whose `---` frontmatter holds `title` and `summary` (one `key: value` per line). `src/server/guides.ts` reads the directory beside it once at startup and strips the frontmatter before serving; the server build copies the files to `dist/guides/` beside `dist/server.js`. Adding a guide is adding a file. When `manual` is requested (over MCP or `GET /api/guides/manual` with `x-botdepot-session`), the server appends a live non-secret summary of listener mode, `~`-shortened config and state directories, launch config, and the active session's `AgentFeatures`. Manual replies can also link to `#ui:<spot>` landmarks registered in `src/shared/ui-spots.ts`; `UiSpotlightProvider` (`src/web/ui-spotlight.tsx`) outlines the landmark on hover/focus without opening collapsed chrome, and flashes/reveals it on click.
    - Future artifact kinds add their own typed tools (e.g., `submit_chart`) or a generic `submit_artifact` tool backed by the same endpoint.
  - Because our server handles `session/request_permission`, it safely auto-approves calls belonging to its own `botdepot` MCP server.
- **Shell channel — CLI subcommands (`config.yaml` `tools: cli`)**:
  - For agents without MCP (Kiro can have MCP turned off by enterprise policy), one server-wide setting, `tools: cli`, replaces the MCP channel. It is global so the server never has to recognize the agent: `Session` attaches no `mcpServers` and sends the `cli` orientation, which tells the agent to run `botdepot guide <topic>` and `botdepot submit diagram <id> [--caption "…"] <<'EOF'` with its shell tool. The settings page offers it as a two-way choice; a change applies to new sessions. An agent reopened after the setting changed may still remember the other channel's tools from its earlier turns.
  - `botdepot` must be on the agent's `PATH` (a global install, or `pnpm link --global` in development). The CLI finds the server through the variables the agent process inherits: `BOTDEPOT_SESSION_ID`, plus `BOTDEPOT_CONNECT`/`BOTDEPOT_AUTH` or `BOTDEPOT_CONFIG_DIR` from `attach`, or the server's own environment for launched agents (`serve --config-dir` sets `BOTDEPOT_CONFIG_DIR`).
  - `botdepot submit` prints a report for the agent to read (`src/cli/submit-report.ts`): the status and revision, each diagnostic as `- <severity> <code>: <message>`, and the `<Diagram id="…" />` reference. It exits 1 when `ok` is false, so the shell tool shows the failure; warnings alone exit 0.
  - Shell commands go through the agent's own permission prompts; allowing them is the user's choice in the agent's settings.
  - Both channels call the same thin client and server REST endpoint.

### 6. Vendoring from `yapparatus`

`yapparatus` (https://github.com/tsaarni/yapparatus) is structured with strict runtime boundaries, which makes vendoring the diagramming stack straightforward.

**Vendor and adapt:**
- **Pure diagram core** (zero DOM/Node deps): `src/diagram/` (builder, layout, edge routing, sequences, trees, records/structures, outlines, diagnostics) and `src/figure/` (font/color primitives), plus minimal diagnostic/address types from `src/document/`.
- **Node compiler glue**: `yapparatus`'s `src/compiler/{author-function,font-measure,lucide-icons}.ts` (sandboxed `vm` runner, `fontkit`, Lucide) live in `src/server/` and are called by `src/server/artifacts.ts`; `src/compiler/stages/diagrams.ts` is not needed since diagrams are reference-only.
- **React diagram renderer**: `src/web/diagram/` (`Diagram`, `DiagramView`, `Step`, `StepControls`, `Legend`), adapted in `diagram.tsx` to drop `yapparatus`'s multi-page router/numbering contexts, plus `src/web/components/{figure-diagnostics,figure-legend}.tsx`.
- **Styling and prose**: `src/web/style/`, `src/web/controls/button.tsx`, `src/web/prose/{flow,blockquote}.tsx`, and `src/web/components/{alternatives,file-tree}.tsx`. `AGENTS.md` keeps the full list of vendored files.

**Do not vendor:**
- `document.json`, multi-page navigation, chapter/figure numbering, Vite virtual modules, single-file HTML bundling, `yapparatus/agent`, or the REST chat polling server.

### 7. Browser Client (React)

- **Layout**:
  - `100dvh` shell following `yapparatus`'s layout and styling principles: slim single-line `40px` translucent top bar aligned with `FileDrawer`, and a foldable sessions overlay drawer (`layer.drawer` + `scrim`, collapsed by default so chat stays unobstructed). The top bar names the session (title, agent, directory) and shows its usage: a cost chip (coins icon and `costLabel` text, in the agent's unit) when the agent reports a cost, and the context gauge; on small screens both keep only the icon, with the value in the tooltip. It shows no session status. A click on the title turns it into a field (Enter or leaving it saves, Escape cancels) that sends `session.rename`. A session starts named after its directory and takes the agent's `session_info_update` titles until the user names it, with `--title` or a rename; that name is kept in the log (the header's `title`, or a `session_info` record with `byUser`) and the agent's titles no longer replace it, also after a continue; the dock hint and the composer's placeholder say the status with its icon (`sessionPrompt` in `src/web/session-prompt.ts`). The top bar keeps only app-wide signals: the `offline` badge and the pill for other sessions waiting for permission.
  - One left edge in a centered `960px` frame (`sizes.frameWidth`, `containerName: "reading"`). Agent prose, quoted thoughts, and notices stay in the `600px` text column (`sizes.textWidth`) at `15px` (`fontSize.reading`) / `1.6` (`lineHeight.relaxed`), about 80 characters per line. A chat is scanned more than read, so its type is a step smaller than a document's while the measure stays bounded. Tool-step summary lines (a group of tool calls, a folded turn, the live status) also end at the text column and truncate. Boxed blocks (diagrams, fenced code blocks, diffs, tool cards, permission cards, `<Excerpt>`, `<FileTree>`, `<Columns>`, and tables) start at their own left edge and grow only to the right: `Breakout` (`src/web/prose/breakout.tsx`) puts each block's right edge on the `760px` line (`sizes.stepWidth`), or on the frame's `960px` edge when its natural width needs more room (`widthStep` in `src/web/width-step.ts`). Steps are measured from the timeline frame's left edge (the element marked `data-width-frame`), which publishes `sizes.stepWidth` and `sizes.frameWidth` as the `--width-step` and `--width-frame` custom properties for `Breakout` to read, so the theme stays the only place the widths are defined, and a tool card indented on the step rail ends on the same line as a code block in the reply. A boxed block is never narrower than the `760px` line unless its container is. When the window is narrower, the breakout track shrinks first, then the text column. `PlanBar` and the integrated `Composer` span the frame, so both of its edges are visible.
  - Each user prompt opens a turn: extra space above it, then a neutral `surfaceRaised` bubble right-aligned to the frame's right edge, in line with the composer, and at most as wide as the text column, with its time in muted text to its left. Position and shape mark the speaker, so the bubble needs no accent color, border, or "You" label; agent output keeps the shared left edge.
  - Timeline text fades out above the composer instead of ending at a hard edge.
  - `TurnRail` (`src/web/chat/turn-rail.tsx`, pure model in `src/web/rail-stops.ts`) navigates long sessions from the timeline's right padding, centred in it (the timeline, plan bar, and composer share a `space.xl3` side inset, so the rail sits 12px from the window's right edge at any width), so it never covers text and fits any window wider than the narrow reading container; it hides on touch screens and in a narrow container. It is an overlay fixed to the top of the timeline: new turns grow it downwards, and neither scrolling nor the dock moves it. It fades out (after 300ms) unless the pointer is over the right-edge strip, its list is open, or it has focus; the wheel over that strip scrolls the timeline. It is quiet: one gray tick per turn, evenly spaced (22px, packed to fit 480px), not proportional to height, because turns under `content-visibility: auto` report estimated heights and one huge reply would crowd the rest. A band and darker ticks show the turns on screen (an `IntersectionObserver`). Ticks are one color: marks for a running turn, an error, or file changes appear only in the list, as an icon and a word. Hovering a tick shows that prompt on one line left of the rail; a click or drag jumps; Alt+↑/↓ step between prompts. The full list of prompts (time, first line, mark) opens only from the button above the rail, down to the dock's edge (`--dock-cover`), and closes on a jump, Escape, or a click outside. Jumps scroll only the timeline, never `scrollIntoView`, which would also shift the app shell. After a jump a Return button under the rail, which stays visible while the rest fades, goes back to where the reader was, kept as a turn and an offset into it (or the end) rather than a scroll offset, since turns rendered on arrival change the height; scrolling back by hand dismisses it. Browser history is left alone, so browser Back still leaves the session.
  - `Dock` (`src/web/chat/dock.tsx`) holds `PlanBar` and `Composer`. With a mouse it lies over the timeline, so the timeline uses the full height; by default it shows the composer in a compact single-line bar with a vertically centered status icon while busy, the prompt input, the queued count (when non-empty), Stop while busy, and Send. Stop and Send share the same `sizes.controlSmall` square plate and horizontal alignment across both minimized and maximized states: both use subtle `icon` plates when minimized, and Send switches to the accent `primary` plate when maximized. Typing anywhere outside a text field (space still scrolls) focuses the minimized prompt directly without expanding the dock, so normal message writing, slash commands, history, queueing, steering, and submitting all work in the minimized bar. Clicking the text field (or the queued pill, or the bar of an ended session) expands the dock in place over the same `<textarea>` to reveal `PlanBar`, the queued prompts list, and the `ModelPicker`/`ModePicker` footer; it never opens on pointer proximity, and clicking Stop or Send does not expand it. Sending, with Enter or the send button, keeps the current state (minimized or expanded) with focus in the prompt. An expanded dock minimizes on a click elsewhere on the page or on Escape in the prompt (which also blurs focus); a draft stays in the compact bar. It minimizes on the finished click, not on the blur at pointer down, so the timeline does not shift under a control between press and release. The timeline keeps room below its last item for the height the dock covers now: the compact bar when minimized, the expanded panel when open, growing with queued prompts, the plan, or a long draft (`src/web/dock-room.ts`, pure and unit-tested; the dock publishes `--dock-room` and `--dock-cover` on its parent and the timeline pads by `--dock-room` plus `space.lg`). When the dock grows, the timeline scrolls down only as far as content the reader saw above the old cover needs to stay above the new one, so nothing moves when that space is empty. When it shrinks or minimizes (Escape, a click back in the page, a steered or edited queued prompt), it gives back that scroll, so the text returns to where it was before the dock expanded. A send drops that scroll to give back, because the reply now holds the reader's place; minimizing later only shrinks the room. Text therefore moves only right after the reader expands, adds to, or dismisses the dock, never on its own. The timeline follows the end while pinned, also when its content changes size without a new item (the dock's room, turns rendered late under `content-visibility`); only the reader's own scrolling (wheel, scrolling keys, touch, a pointer press) unpins it, never the browser's scroll anchoring. Scrolling over the dock scrolls the timeline behind it, unless the prompt or a menu under the pointer can scroll itself. The dock stops at the timeline's scrollbar (its measured width, published as `--dock-scrollbar`, but at least `space.lg` for overlay scrollbars, which take no width), so the scrollbar stays reachable down to the window's bottom edge. The extra strip beyond the scrollbar is `--dock-overlap`; the composer pads its right side by that much less, so its box lines up with the timeline frame at every width. The page root has `overscroll-behavior-y: none`, so a vertical scroll that reaches it never rubber-bands the whole app on macOS while horizontal history swipes still work. On touch screens (`when.noHover`) the dock is always expanded and takes its own space.
  - Inside a `<Columns>` panel, a wide block fills the panel under its label; the container already took its width step. `yapparatus`'s `<Tabs>` is not registered: a chat reply gives one answer, and tabs hide the alternatives from a reader scanning the timeline. `alternatives.tsx` stays vendored unchanged. Wide reply blocks carry `yapparatus`'s `Flow` `breakout` flag so panels let them use the full width.
  - Under each prompt and each finished reply, a `MessageMeta` row (`src/web/chat/message-meta.tsx`) fades in on hover or focus (always shown on touch screens): the time as `5m ago`, with the date and clock time when not today (`messageTimeLabel` in `src/web/turns.ts`, refreshed every 15s, full time on hover), for a reply the turn's duration (`took 1m 12s`: from the prompt to the reply's `completedAt`, which the server stamps when the message stops streaming; `turnDurationMs` in `src/web/turns.ts`), Copy (the raw text to the clipboard), and for a reply followed by a rewindable prompt, Rewind (the newest reply has nothing after it, so it has none). Copying the session is not offered here; it is in the drawer. Both are icon-only `IconAction`s (`src/web/controls/icon-action.tsx`): no background or border, a muted icon that takes the text color on hover, and the name as tooltip and label. Rewind asks "Rewind to here?" with confirm and cancel icons. Code-block and excerpt buttons use the same control, and `Disclosure` toggles (work trace, tool groups, tool cards, raw payloads, the plan bar) show no hover box either; only their text darkens. The row keeps its height while hidden, so hovering never moves text. It replaces the time beside the prompt and the `Received …` line under the last reply.
  - The sessions drawer orders sessions by recent activity (newest activity first under `Today` / `Yesterday` / `This week` / `Older`, each row naming its directory, with row order frozen while the drawer stays open so working sessions do not jump under the pointer) or by directory (folders ordered alphabetically by name, then parent/host, with sessions inside each folder ordered alphabetically by title, so no time ever moves a row); both use the same collapsible group headings with indented rows and a guide line; a header button collapses or expands every group in the view, and a collapsed group still shows its sessions that wait for permission. Hovering a row opens `SessionCard`: status and age, title, the latest prompt, agent and model, `~` path, host when remote, and, on a quiet inset panel, figures as a value over a label: prompt and tool call counts, the cost in the agent's unit, and context usage with its meter; then start time, run length, and id; the server computes these from the session's items, config options, and usage as `SessionInfo.summary`; the choice and collapsed groups are per-browser `localStorage`. The open session is a neutral filled row. A host is named only when it differs from the host most sessions run on. `botdepot attach` reports the host's home directory (`homeDir`, from `os.homedir()`) beside `cwd`, which stays the real absolute path. `Session.info()` sends `displayCwd`, the directory with the home directory as `~` (`tildePath` in `src/shared/host-fs.ts`, the same rule file views use), and every place that shows a directory (title bar, drawer, session card, start screen, and the continue command's `cd`) renders it, so no `/Users` or `/home` guessing is needed and the rule lives in one place. `homeDir` stays on the server. Each live session row shows Terminate (power off) and each stopped session row shows Delete, both on hover in the drawer and on the start screen; terminating a live session turns that control into Delete. Each group heading has a Delete button on hover; group delete removes every session in the group, live ones included, through one `sessions.delete` message with the session ids. Deleting, and clearing ended sessions, asks for confirmation in place, and a group's confirmation says how many of its sessions are still live.
  - <a id="text-fields-line-editing-and-completion"></a>**Text fields: line editing and completion.** The composer's prompt and the launch form's directory field share one mechanism, built in-house: no maintained library offers readline keys for a native field, and completion libraries render their own DOM or do not tell Tab from Enter.
    - **Line editing** (`lineCommand` and `applyLineCommand` in `src/web/line-editing.ts`, pure; `handleLineEditingKey` in `src/web/line-editor.ts`): Ctrl-A/E line start and end, Ctrl-B/F character, Alt-B/F word, Ctrl-D/H delete character, Ctrl-K/U kill to line end and start, Ctrl-W and Alt-Backspace kill the previous word, Alt-D the next, Ctrl-Y yank, Ctrl-T transpose. "Line" is the caret's line in a multi-line draft, and Ctrl-K at a line's end kills the line break. One kill buffer serves every field, and BotDepot runs every kill and yank itself, also on macOS, so Ctrl-Y yanks what Ctrl-U or Ctrl-W removed. Ctrl-A moves to the line start on Linux and Windows too, instead of selecting all. On Apple platforms Option types characters, so Alt-B/F/D are left to it; Chrome on Linux and Windows keeps Ctrl-W, Ctrl-N, and Ctrl-T for itself, so Alt-Backspace and ↑/↓ cover them there. `config.yaml` `ui.lineEditing: browser` (the settings page's Web UI section) turns these keys off for every browser and leaves them to the browser and the operating system; `server.info` carries the setting, and `setLineEditing` in `src/web/line-editor.ts` holds it. Every text change goes through `replaceText` (`src/web/text-field-edit.ts`), which selects the range and calls `document.execCommand("insertText")`, so the browser's undo history and React's `onChange` both see it.
    - **Completion terms**: a **trigger** (`findTrigger` in `src/web/completion-trigger.ts`) is the span being completed: a `command` while the whole draft is `/word`, or a `mention`, `@` and the non-space text before the caret at the start or after whitespace; the directory field's trigger is its whole value. A **source** turns a trigger into **candidates** (`Candidate` in `src/web/completion.ts`): the agent's commands, workspace entries, server directories, recent directories. The **completion menu** (`CompletionMenu`, `src/web/chat/completion-menu.tsx`) lists them with optional group headings; `useCompletionMenu` keeps the **active** row and resets it whenever the trigger changes. Keys (`completionAction`): ↑/↓ and Ctrl-N/P move, Tab **completes**, Enter **accepts**, Escape **dismisses** until the trigger changes. The composer handles a key in order: the open menu, line editing, then its own keys (Shift+Enter continues or exits Markdown bullet and numbered lists via `continueList` in `src/web/list-continuation.ts`, Enter sends, ↑/↓ and Ctrl-P/N at the first or last line recall history). Pasting `text/html` that contains `<ul>` or `<ol>` lists (e.g. from MS Teams or Google Docs) converts them to Markdown lists (`htmlListToMarkdown` in `src/web/paste-list.ts`), while non-list pastes stay plain text.
    - **Mentions**: `@path` completes per directory like a shell (`completePath` and `tabCompletion` in `src/web/path-completion.ts`, shared with the directory field). Listings come from `GET /api/sessions/:id/file?path=<dir>` through the session's `SessionFileProvider`, so remote hosts work over `/ws/host`; `useWorkspaceEntries` reuses a listing for 10 s. `mentionDir` lists relative paths against the session's directory, and absolute, `~`, and `..` paths as given, since files outside the workspace are often worth mentioning too. A mention starts with no active row, so Tab adds the common prefix; Enter takes the chosen or first entry. A directory completes with `/` and keeps the menu open; a file completes with a space and closes it. The prompt is sent as plain text: agents read `@path` as a file reference.
    - **Prompt attachments**: `AgentFeatures.acceptedAttachmentTypes` carries the MIME types the connected agent accepts, derived once in `src/server/agent-adapter.ts` from ACP `promptCapabilities` (`image` → `image/png`, `image/jpeg`, `image/webp`, `image/gif`; `embeddedContext` → `text/plain`, `text/markdown`, `application/pdf`). The composer accepts paste, drag-and-drop, and file-picker uploads when non-empty. `POST /api/sessions/:id/attachments` stores raw bytes under `sessions/<id>/attachments/<uuid>.<ext>` (10 MB cap) and returns `{ id, mimeType, name, size }`; `GET /api/sessions/:id/attachments/:id` serves it back with `X-Content-Type-Options: nosniff` and immutable caching. `session.jsonl`, `TimelineItem`, `QueuedPrompt`, and `/ws/ui` `prompt.send` carry only those lightweight refs. When forwarding to ACP, `Session` loads the bytes and `buildPromptBlocks` encodes `image/*` as ACP `image` (base64), `text/*` as `resource` (`text`), and `application/pdf` as `resource` (`blob`).
  - Permission requests are answered with the buttons only, not keyboard shortcuts: focus usually stays in the composer, and a stray Enter must never approve a command.
  - Interface icons are Lucide, imported as `~icons/lucide/<name>` through `unplugin-icons` (as in `yapparatus`) and named in `src/web/controls/app-icon.tsx`. Status always has an icon as well as a color: tool calls, plan entries, sessions (`SessionStatusIcon`), notices, and the permission card.
  - Config options are placed by ACP `category` (`placeConfigOptions` in `src/web/config-placement.ts`, pure and unit-tested), so no agent names reach the browser:
    - `model` → the composer's `ModelPicker`; with it, below the model list, the options that configure the model: `thought_level`, `speed`, `model_config`.
    - `mode` → the composer's `ModePicker`.
    - Everything else (no category, an unknown one, or a model setting when there is no model selector) → `SessionSettings`, an icon-only sliders button after the mode picker. Settings such as Autopilot change how the agent handles the next prompt, so they sit with the model and mode, not in the top bar, which describes the session.
    - An extension fixes a non-standard category on the server (`AgentHooks.configOptions`); Kiro's `thinking` becomes `model_config`. The adapter keeps ACP select groups as `ConfigOptionChoice.group`.
  - The model and mode pickers list choices on one line each (`OptionList`): a search field replaces the heading when there are more than 8, the agent's groups show as quiet headings, arrow keys and Enter pick, and the keyboard moves into the list when it opens. Settings are `SettingRow`s: the label above a segmented control, or a short list when the choices do not fit on one row (`fitsSegmented`). The selected choice has a check icon as well as the accent color. A fixed two-line `DescriptionFooter` shows the description of the choice under the pointer or keyboard, else the current one (session settings: a short placeholder), so the popover never resizes; screen readers get each description from its choice (`aria-describedby`). The model trigger reads `model · effort`; picking a model keeps the popover open when there are model settings, and closes it otherwise. A mode pick closes it.
  - 3-state color scheme (`System` / `Light` / `Dark`) from `config.yaml` `ui.colorScheme`, chosen on the settings page and the same for every browser. `ui.theme` is reserved for named StyleX themes, each with a light and a dark variant that the color scheme picks between. `server.info` carries it, so a save applies it to every open page; the browser caches the last value in `localStorage` only to install it on `document.documentElement` before first paint, with root typography smoothing, `tabular-nums` counters, and `theme-color` sync.
- **Timeline & live workspace panels**:
  - User prompt bubble (neutral, right-aligned, opens each turn)
  - Agent thoughts (`agent_thought_chunk`) and narration shown in the work trace
  - Structured tool-call cards (command/args, status spinner, collapsible stdout/stderr, structured `tool_call.content` diffs/terminal output, clickable `locations`)
  - **ACP `plan` checklist**: `plan` / `plan_update` / `plan_removed` updates live in `SessionLiveState.plans` (via `session.patch`) and render as a collapsible checklist bar pinned above the composer while active.
  - **Workspace Changes ("Files Changed" drawer)**: Because agents can modify files as side effects of shell commands (`python3 -c`, `cp`, `rm`, `pnpm add`, formatters) without calling `write_file`/`edit_file`, ground-truth file tracking runs on the local server against `session.cwd`:
    - **Git repos**: Capture a baseline tree SHA at session/turn start using a temporary `GIT_INDEX_FILE` (`git add -A` + `git write-tree`, never touching the user's real index or working tree), then diff against it on `onTurnState("idle")` (`git diff --numstat` / `git diff`) to list every modified, added, and deleted file with full diffs—regardless of which tool or ACP agent made the change.
    - **Non-git directories**: Fall back to aggregating ACP `tool_call` `locations`/`content` diffs (optionally augmented by a lightweight `mtime`/size scan).
    - Inline ACP `tool_call` diffs still provide chronological, per-call context inside the timeline.
  - Interactive permission request banner/card (`session/request_permission`)
  - Assistant response rendered via the progressive Markdown -> MDX renderer with interactive `<Diagram>` / `<Step>` walkthroughs, `<Legend>`, and copyable code blocks.
  - **Timeline performance, folding & scroll UX**:
    - Shared `Disclosure` control (`inline`, `card`, and `bar` variants with lazy body mounting) powers `PlanBar`, tool runs, `ToolCard`, and grouped consecutive `read`/`search` tool calls (`groupStepEntries`).
    - **Work trace** (`TurnSteps`, `src/web/chat/turn-steps.tsx`): a turn's steps before its reply are split at each thought and narration (`segmentSteps` in `src/web/turns.ts`), so the reader follows what the agent is doing without opening anything. Each segment shows its text, then folds the tool calls after it under one line: the tool's title for a single call, otherwise what the calls did (`summarizeToolCalls`: "Edited 2 files, ran 1 command", counting distinct files), with failures named in text and the run's duration. Narration reads in body color; thoughts are muted and clamped to three lines behind *Show more*. The trace hangs on a thin rail with one marker per segment, set by shape: a filled dot for narration, a hollow ring for a thought, a small dot for tool calls with no text before them, and a pulsing accent dot for the live status. The live status is the last row on the rail for the whole active turn, from the prompt until the turn ends, also while a lone reply streams: it says what the agent is doing (`Thinking…`, `Writing response…`, or `Working…` while a tool runs) and how long the turn has run since the prompt. Running tool rows have no dot of their own; they show the tool's title and the run's live elapsed time, so the rail has one live mark and never bounces between tool calls. While a multi-step turn is still active, a trailing `agent_message` stays on the rail as narration until the turn ends, so intermediate narration never jumps out into `.agent-reply` and back into the rail when the next tool call starts. The rail and its `24px` indent set the trace apart from the reply, which keeps the shared left edge at reading size. A turn that ended on a failed tool call with no reply opens that run.
    - **Work steps mode**: `config.yaml` `ui.workSteps` (`folded`, `steps` default, or `tools`, chosen on the settings page and carried in `server.info`) sets the default work-trace detail for every browser. A top-bar 3-state button (`StepsButton`, `src/web/step-folding.ts`) temporarily overrides it in memory for the current page without persisting: `steps` (thoughts and narration shown, tool runs folded), `tools` (tool runs and groups also expanded to show each collapsed `ToolCard`), and `folded` (the whole trace under one summary line per turn). A folded settled turn names what its steps did (`summarizeSteps`: "2 thoughts, edited 1 file, ran 1 command") with failures and the turn's duration; a folded running turn shows its live status and elapsed time. The reader can open one folded turn; changing the mode resets per-turn overrides. A turn that ended on a failed tool call with no reply starts open.
    - Settled turns keep stable object references (`stabilizeTurns`) so `React.memo(TurnView)` skips them during streaming; each turn wrapper uses CSS `content-visibility: auto` + `contain-intrinsic-size: auto 200px` so the browser skips off-screen layout/paint while preserving native `Cmd+F`, cross-message selection, and local UI state.
    - Sticky bottom auto-scroll (`overflow-anchor: auto`) pauses when the user scrolls up and shows a floating round arrow button (*Jump to latest* in its label and tooltip).
- **Styling & theming**:
  - Use **StyleX** (`@stylexjs/stylex` + `@stylexjs/unplugin` + `theme.stylex.ts` via `defineVars` / `createTheme`) across both the web app and vendored `yapparatus` diagram components. This makes the app cleanly themeable and lets `src/web/diagram/*` vendor almost verbatim for easy syncing with `yapparatus`.
- **Security & host-side file access (`/ws/host`)**:
  - One listener, localhost-only plain HTTP by default (`http://127.0.0.1:5173`, `server.json` with `0600` permissions); see [Explicit Vite Server](#1-explicit-vite-server) for network addresses, `listen.insecure`, and who may launch and edit settings.
  - Over HTTPS the CLI pins the server's SHA-256 certificate fingerprint (from `--auth <token>.<fp>` or `server.json`) before sending any HTTP upgrade or `Authorization: Bearer` header. MCP routes through the stdio `botdepot mcp` bridge so agents never need to trust self-signed certificates.
  - `/ws/agent` and `/ws/host` require `Authorization: Bearer <token>` on the HTTP upgrade request (and `/ws/host` scopes to the session via `X-Botdepot-Session: <sessionId>`).
  - `/ws/ui` and unauthenticated `/api/*` routes validate `Host` (a loopback listener accepts only loopback names; a network listener accepts any name it is reached by, through any interface, and `pnpm dev` opens Vite's `server.allowedHosts` to match), `Origin`, `Sec-Fetch-Site` (`same-origin` / `none`), and `X-Botdepot-UI` (for JSON APIs) to block DNS rebinding and cross-site access. Bearer-authenticated `/api/*` calls are authorized by the shared token regardless of `Host`.
  - Raw file responses (`/api/sessions/:id/file/raw`) enforce `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`, `X-Content-Type-Options: nosniff`, and an explicit inline MIME allowlist (forcing `Content-Disposition: attachment` for `.html`/unknown types); `.md`/`.mdx` previews in the file drawer compile strictly as plain Markdown (`format: "md"`).
  - `botdepot attach` opens an outbound `/ws/host` WebSocket (zero listening ports on the client) that serves `fs.stat` / `fs.read` / `fs.readdir` (and future `git.*`) with the client's exact OS permissions, `cwd`, and `~` resolution.
- **File viewer, inline excerpts & Shiki highlighting**:
  - Server-side lazy Shiki singleton (`src/server/highlight.ts`, using the zero-WASM JS regex engine with a 1-line switch to Oniguruma WASM) emits dual-theme (`dark`/`light`) structured `HighlightedLine[]` tokens rendered through one shared `<SourceView />` across MDX fenced code blocks, inline `<Excerpt />` cards, and `<FileView />` (wrapped by the resizable right-side `FileDrawer`, collapsing to an overlay drawer on narrow viewports), plus `ToolCard` `<DiffView>` hunks.
  - Prose `file://` and relative file links (`#L10-L25`) open directly in `FileDrawer` scrolled and highlighted at the target lines.

#### `/ws/ui` WebSocket API

One multiplexed WebSocket serves both the sidebar (all sessions) and the currently subscribed session. Reconnecting refreshes `session.list` and re-subscribes automatically; streaming `timeline.delta` frames are batched on `requestAnimationFrame`.

**Browser → Server (`domain.verb`)**

| `type` | Payload | Purpose |
|---|---|---|
| `session.subscribe` | `{ sessionId: string \| null }` | Subscribe to one session (receives `session.data` or `session.not_found`) |
| `session.launch` | `{ requestId, agentId, cwd }` | Start a configured agent on the server host in `cwd` (receives `session.launched` or `launch.failed`) |
| `session.continue` | `{ requestId, sessionId }` | Launch the configured agent matching an ended session's command in its `cwd`, continuing it (receives `session.launched` or `launch.failed`) |
| `session.terminate` | `{ sessionId }` | End a live session's agent and keep the session: an attached agent's `botdepot attach` stops it and exits, a launched one gets SIGTERM. An info notice records it, and the session can be continued or launched again |
| `sessions.delete` | `{ sessionIds }` | Close and delete the given sessions from memory and disk, broadcasting one updated `session.list` |
| `sessions.clear_ended` | `{}` | Delete all `ended` and `error` sessions from memory and disk |
| `prompt.send` | `{ sessionId, text, steer? }` | Send a prompt immediately when `idle`, or append to `queuedPrompts` when busy; with `steer`, send it into the running turn when the agent can |
| `prompt.steer` | `{ sessionId, promptId }` | Move a queued prompt into the running turn |
| `prompt.dequeue` | `{ sessionId, promptId? }` | Remove one queued prompt (or clear all) without cancelling the active turn |
| `prompt.cancel` | `{ sessionId }` | Cancel the active turn (queued prompts remain and fire on `onTurnState("idle")`) |
| `session.copy` | `{ sessionId }` | Copy the session up to its newest finished reply into a new one named "*title* (copy)" |
| `session.rename` | `{ sessionId, title }` | Name the session; the agent's titles no longer replace it |
| `prompt.rewind` | `{ sessionId, itemId }` | Rewind to the reply before the prompt `itemId`, dropping that prompt and what follows; ignored while a turn runs |
| `config.set` | `{ sessionId, configId, value }` | Update a config option (Model, Mode, etc.) |
| `permission.respond` | `{ sessionId, requestId, optionId, scope? }` | Approve, reject, or cancel (`null`) a pending permission request; `scope` is one of the request's `scopes`, for an "always" answer |

**Server → Browser (`session.*`, `timeline.*`, `artifact.*`)**

| `type` | Scope | Purpose |
|---|---|---|
| `server.info` | Each client (on connect, once the listener is bound, after settings are saved) | `connectInfo` (connect URLs, `--auth` value, `tls`, `insecure`, `loopbackOnly`, `discoveryFile`), `ui` (`colorScheme`, `lineEditing`), and `launch: { agents, hostname }` while `launch.enabled` is on |
| `session.launched` | Launching client | The launched session's id, by `requestId` |
| `launch.failed` | Launching client | Why a launch was refused, by `requestId` |
| `session.list` | All clients (on connect) | Initial sidebar list of `SessionInfo[]` (active and archived sessions) |
| `session.info` | Broadcast to all | Sidebar/header `SessionInfo` update (`status`, `title`, `updatedAt`) |
| `session.data` | Subscribed client | Full `SessionData` on subscribe (`items`, `artifacts`, `configOptions`, `usage`, `queuedPrompts`, `permissionRequests`) |
| `session.not_found` | Subscribed client | Requested `sessionId` does not exist |
| `session.patch` | Subscribed session | Partial `SessionLiveState` update (`{ sessionId, patch }`) for `configOptions`, `availableCommands`, `usage`, `queuedPrompts`, or `permissionRequests` |
| `session.cleared` | Subscribed session | `/clear` started a new agent conversation: drop the timeline, plans, and usage |
| `session.rewound` | Subscribed session | A rewind: drop the prompt `itemId` and every later item, the plans, and the usage |
| `timeline.upsert` | Subscribed session | Append new timeline item or update `tool_call` / `plan` in place by `id` |
| `timeline.delta` | Subscribed session | Live streaming text chunk for the active `agent_message` / `agent_thought` |
| `timeline.block` | Subscribed session | One newly compiled MDX `function-body` block at `block.index` |
| `artifact.upsert` | Subscribed session | Compiled artifact update routed directly into the per-key React `artifactStore` |

## Directory Layout

Each directory under `src/` targets one runtime; `AGENTS.md` lists what each may import.

```
botdepot/
├── DESIGN.md, AGENTS.md
├── package.json
├── vite.config.ts           # Dev server + web app build (mounts src/server/plugin.ts)
├── vite.cli.config.ts       # Bundles src/cli/ into dist/cli.js
├── vite.server.config.ts    # Bundles src/server/serve.ts into dist/server.js
├── playwright.config.ts
├── docs/                    # acp-capabilities-<agent>.md per target agent
├── scripts/
│   ├── mock-agent.ts        # `pnpm mock-agent <preset>` against the running `pnpm dev`
│   └── test-server.ts       # Isolated server for browser tests
├── tests/
│   ├── unit/<directory>/    # node --test, mirrors src/
│   ├── browser/             # Playwright specs
│   └── mock-agent/          # Mock ACP agent, turn plans, presets
└── src/
    ├── protocol/            # Pure wire types: ws-agent, ws-ui, ws-host, rest-api, server-config, connect
    ├── document/, figure/   # Vendored pure diagnostic, page, font and color types from yapparatus
    ├── diagram/             # Vendored pure diagram compiler from yapparatus
    ├── shared/              # blocks.ts (pure block splitter), host-fs.ts, paths.ts (XDG paths)
    ├── cli/                 # Zero-dependency CLI (dist/cli.js)
    │   ├── index.ts         # Entry: serve, attach, mcp, submit, guide
    │   ├── attach.ts        # Spawns the agent, relays NDJSON, resumes, serves /ws/host
    │   ├── client.ts        # REST client (server.json discovery or pinned HTTPS)
    │   ├── mcp.ts           # stdio-to-HTTP MCP bridge (`botdepot mcp`)
    │   ├── submit-report.ts # `botdepot submit` result as text for the agent's shell
    │   └── tls-client.ts    # Fingerprint-pinned HTTPS + WSS client
    ├── server/
    │   ├── plugin.ts        # Vite plugin: sets Vite's server from the listener, server.json
    │   ├── listener.ts      # The one listener: address, HTTP or HTTPS, connect info
    │   ├── serve.ts         # Standalone `botdepot serve`
    │   ├── server.ts        # Session registry, /ws/agent, /ws/ui, /api/* (REST + MCP)
    │   ├── session.ts       # Protocol-agnostic Session
    │   ├── agent-adapter.ts # ACP adapter; agent-extension.ts seams, <agent>-extension.ts per agent
    │   ├── agent-transport.ts # AgentTransport: resumable-ws.ts (attach) or process-transport.ts (launch)
    │   ├── resumable-ws.ts  # seq/ack-buffered /ws/agent transport
    │   ├── process-transport.ts # Stdio of an agent the server launched
    │   ├── agent-commands.ts # config.yaml `agents` with built-in defaults
    │   ├── settings-file.ts # The settings page's reads and writes of config.yaml
    │   ├── store.ts         # session.jsonl and artifact persistence
    │   ├── mdx.ts           # Per-block MDX compiler; highlight.ts is the Shiki singleton
    │   ├── artifacts.ts     # Artifact compiler (author-function, font-measure, lucide-icons)
    │   ├── mcp.ts
    │   ├── guides.ts        # Loads guides/<topic>.md; holds ORIENTATION_PROMPT
    │   ├── guides/          # Agent guides as Markdown with title/summary frontmatter
    │   ├── files.ts, host-rpc.ts  # Workspace files over /ws/host; local-file-provider.ts for launched agents
    │   └── config.ts, listen.ts, tls.ts, home-path.ts
    └── web/
        ├── main.tsx, app.tsx      # React entry and shell
        ├── use-sessions.ts        # /ws/ui client hook
        ├── artifact-store.ts      # Per-key artifact store
        ├── mdx-renderer.tsx       # Runs compiled blocks with the component registry
        ├── *.ts                   # Pure view logic (turns, rail-stops, dock-room, width-step, slash-commands, …)
        ├── chat/                  # Timeline, Dock, Composer, PlanBar, ToolCard, TurnRail, Sidebar, SessionCard, …
        ├── components/            # SourceView, FileView, DiffView, Excerpt, vendored FileTree, Alternatives, …
        ├── prose/                 # Breakout, vendored Flow and Blockquote
        ├── controls/              # AppIcon, Disclosure, vendored Button
        ├── style/                 # Vendored StyleX theme and styled()
        └── diagram/               # Vendored React <Diagram>, <Step>, <Legend>
```

## Implementation Phases

1. **Phase 1 — Core Loop & Mock Agent**
   - Initialize TypeScript/pnpm/Vite/React project.
   - Implement Vite server plugin (`server.json` write/cleanup), `/ws/agent`, `/ws/ui`, and session store.
   - Implement thin CLI launcher (`botdepot attach -- <cmd>`) and a small test ACP agent (now the mock agent).
   - Build basic React sidebar, timeline, prompt composer, and live streaming text.
2. **Phase 2 — Full ACP Protocol Support**
   - Wire `@agentclientprotocol/sdk` (`ndJsonStream`) on the server for `initialize`, `session/new`, `session/prompt`, `session/cancel`, `session/update`, and `session/request_permission`.
   - Render thoughts, tool calls, diffs, plans, and interactive permission approval cards.
   - Verify with a real local ACP CLI agent.
3. **Phase 3 — Vendored `yapparatus` Diagrams, Artifact Registry & Progressive MDX** *(Complete)*
   - Vendored `yapparatus`'s pure diagram compiler, Node VM/font/icon glue, StyleX theme tokens, and React `<Diagram>` / `<Step>` / `<Legend>` / `<Diagnostics>` components.
   - Implemented the Per-Session Artifact Registry (`PUT /api/sessions/:id/artifacts/:kind/:id`), shared thin REST client, server-side MCP (`POST /api/mcp`) + stdio bridge (`botdepot mcp`), and globally runnable `dist/cli.js` (`attach`, `mcp`, `submit`, `guide`).
   - Implemented server-side `@mdx-js/mdx` compilation (`function-body`) with per-block Markdown fallback and client-side `runSync()` evaluation.
4. **Phase 4 — Workspace Visibility, Polish & Production Lifecycle**
   - **Workspace & ACP visibility**:
     - Ground-truth **"Files Changed" drawer**: git shadow-index baseline (`GIT_INDEX_FILE` + `git add -A` + `git write-tree` at session/turn start, diffed on `onTurnState("idle")` without touching the user's real index/working tree) executed on the client via `/ws/host` + non-git fallback.
     - **Rich `tool_call` cards** *(implemented)*: compact grouping of consecutive `read`/`search` calls (`groupStepEntries` + shared `Disclosure`), typed `toolCall.content` (`diff` via Shiki `<DiffView>`, `content` text/image/resource blocks, `terminal`/`session` badges), clickable `locations` (`path:line` opening `FileDrawer`), `kind`-aware icons, status icons (spinning `loader-circle`, `circle-check`, `circle-x`, `circle-dashed`) with an error edge on failed calls, live elapsed timer (`startedAt` / `completedAt`), and nested `Raw payload` disclosure when structured content is present.
     - **Parallel permission requests** *(implemented via `session.data` / `session.patch` `permissionRequests: PermissionRequest[]`)*: all concurrent `session/request_permission` requests are streamed to the subscribed session and rendered together with `(i of N)` indexing.
     - **ACP elicitation forms & URLs** *(implemented via `session.data` / `session.patch` `elicitationRequests: ElicitationRequest[]` and `elicitation.respond`)*: `AcpV1Adapter` advertises `clientCapabilities.elicitation: { form: {}, url: {} }`, normalizes `elicitation/create` requests (form schemas with string/single-select `enum`/`oneOf`, multi-select `items.enum`/`anyOf`, number/integer, and boolean fields, plus URL mode) into pure protocol types, and forwards `elicitation/complete` notifications to dismiss completed URL requests. Pending elicitations transition the session to `waiting_input` (unless a permission request holds `waiting_permission`), block steering and rewind like permissions, and cancel cleanly on Stop, turn end, or disconnect. `ElicitationCard` (backed by pure `src/web/elicitation-form.ts`) renders interactive form controls with client-side validation, safe `http:`/`https:` URL links, and Accept/Decline/Cancel actions. Enables structured prompts for Antigravity (`ask_question`), Claude Code (`AskUserQuestion` and MCP elicitation), and Pi (extension UI and auth), with Kiro's `_kiro/mcp/elicitation` as a possible extension later.
     - **Mid-turn cancel & queue** *(implemented)*: **Stop** sends `session/cancel` without clearing `queuedPrompts`, so any queued follow-up fires automatically on `onTurnState("idle")` (or the user steers one into the running turn).
     - **Pinned ACP `plan` checklist** *(implemented)*: `plan`, `plan_update`, and `plan_removed` update `SessionLiveState.plans` (via `session.patch`) and render in a collapsible `PlanBar` above the composer.
     - **Composer & scroll UX**: sticky auto-scroll during streaming with floating **Jump to latest** button, `content-visibility: auto`, and stabilized turn memoization *(implemented)*; and `/` slash commands *(implemented)*:
       - **Popup**: while the whole draft is a single `/word`, a listbox above the composer shows the matching commands (name prefix first, then substring, in the agent's order), one line each with a truncated description. ↑/↓ select, Tab completes to `/name ` (the command's `inputHint` then shows in the composer footer), Enter runs a command without input and completes one with input, Escape closes. Matching lives in the pure `src/web/slash-commands.ts`. A command is sent as ordinary `session/prompt` text, as ACP specifies.
       - **Prompt history** *(implemented)*: ↑ on the prompt's first line shows the session's previous prompt, and further ↑ steps back to older ones; ↓ on the last line steps forward and, past the newest, brings back the draft the user was writing. Editing a recalled prompt makes it the draft. ↑ in an empty box still edits the last queued prompt first, and the popup keeps ↑/↓ while it is open, but a recalled `/command` does not open it. The history is the timeline's `user_message` texts without consecutive repeats, so it follows the session across reloads and starts empty after `/clear`. The logic lives in the pure `src/web/prompt-history.ts`.
       - **`/clear`**: ACP has no clear method and none of the target agents advertises one (Claude Code resets on the text `/clear` but hides it from its command list; Kiro V3, agy, and Pi expect a new session), so BotDepot adds a `builtin` `/clear` to the list unless the agent advertises its own `clear`, which then wins. `Session` handles it when the prompt is dispatched, so a `/clear` typed during a turn queues in order. `AgentAdapter.newSession()` sends `session/new` with the same cwd, MCP servers, and orientation, then `session/close` on the old session when `sessionCapabilities.close` is advertised; updates from the old session are dropped. The new session starts on the agent's defaults, so `Session` sets the last config values (model first) on it, as it does on continue. The BotDepot session keeps its id, so the attached process's `BOTDEPOT_SESSION_ID`, the MCP shim, `/ws/host`, and transport resume stay valid. The timeline, plans, and usage are hidden (`session.cleared` to browsers, a `clear` log record for replay) and an info notice confirms the new conversation; artifacts are kept.
       - **Rewind** *(implemented)*: a finished reply's hover row offers Rewind, which keeps that reply and drops everything after it. The adapter declares `clientCapabilities.session.cursors`, and an agent that supports `session/fork` then sends `cursor_update` as it takes in each prompt. ACP v1 does not echo the client's prompt, so a live prompt's cursor is anchored `after` the entity before it (Claude Code: the previous reply), or `before` a user message the agent did report; the first prompt, and the first after a resume or a fork, has nothing before it and gets none. Once a cursor with either anchor is open to `fork`, the adapter reports a `RewindPoint` (`{ acpSessionId, cursorId }`), and `Session` attaches it to the newest prompt only while that prompt is still the last timeline item, so a cursor inside a turn is never taken for a prompt boundary (`rewindable` on the item, logged as `rewind_point`). The reply before a rewindable prompt shows Rewind, which asks for confirmation in place and sends `prompt.rewind` with that prompt's id. While no turn runs, `Session.rewind` calls `AgentAdapter.forkAt(point)`, which sends `session/fork` with that session and cursor, switches to the fork, and closes the old session like `/clear`. A point keeps the ACP session that announced it, because a fork does not inherit the source's cursors; forking an older session at its cursor gives the same history, also after that session was closed (probed with Claude Code). The agent announces no cursor for the first prompt of a fork, so `Session` gives that prompt the point it just forked at (`forkedAt`): the history before it is that point, and the reply above it can be rewound to again. The saved config values are set on the new session, and the timeline drops the prompt and everything after it (`session.rewound`, a `rewind` log record). The newest reply has nothing after it to drop, so it has no Rewind; going back to an empty conversation is `/clear`. Kiro sends no cursors but forks at a message id (advertised as `sessionCapabilities.fork._meta.kiro.messageId`) and keeps that message's whole turn, so its extension tracks each ACP session's last message (`turn_end`, else the prompt's `user_message_id_assigned`) and, as the next prompt is assigned an id, reports a `RewindPoint` whose `cursorId` is that message id; `forkParams` sends it as `_meta.kiro.messageId`. A compaction makes earlier rewind points useless (Kiro then answers "Message … not found"), so the adapter reports `compacted` and `Session` drops every rewind point (a `compact` log record for replay).
      - **`/compact`** *(implemented for agents with `canCompact`)*: BotDepot adds a `builtin` `/compact` unless the agent advertises its own; it calls `AgentAdapter.compact()` (Kiro: `_kiro/session/compact`), keeps the timeline, and confirms with a notice. Kiro also compacts on its own near the context limit; both kinds report `compacted`.
   - **Security & host files** *(implemented)*:
     - Validate `Host` (`127.0.0.1` / `localhost` / `[::1]`), `Origin`, `Sec-Fetch-Site`, and `X-Botdepot-UI` on `/ws/ui` and `/api/*` for DNS rebinding / cross-site protection.
     - Outbound `/ws/host` RPC channel in `botdepot attach` (`fs.stat`, `fs.read`, `fs.readdir`) backing `GET /api/sessions/:id/file`, `GET /api/sessions/:id/file/raw` (sandboxed CSP + safe inline MIME allowlist), and `POST /api/sessions/:id/diff` to power `FileDrawer`, clickable `locations`, prose links, `<Excerpt />`, and `<DiffView>`.
   - **Copy a session as a new starting point** *(implemented for agents with `session/fork`)*: prepare a base session with introductory work, then copy it for each task, so every task starts from the same context. Any live or ended session whose agent advertises `sessionCapabilities.fork` (`AgentFeatures.canFork`, persisted on the `agent` log record) and is not `awaitingAgent` can be copied with one click: the branch icon on its drawer row copies it up to its newest finished reply (and the server enforces the same check on `session.copy`). Copying is a session action, so it lives only in the drawer; a reply's hover row offers Rewind instead. Nothing opens: the copy appears in the drawer as "*source* (copy)", then "(copy 2)" and on, the first name no session has (`copyTitle`), and the user opens it there and renames it from the title bar. The browser sends `session.copy`; `Session.copyLog` builds the copy's log (a header with the name, so the agent's titles do not replace it, and `copiedFrom`; the timeline records up to the newest finished reply with their rewind points; the config values; and a `fork_source` record), and the server writes it with the artifacts, loads it like an archived session, and lists it. A copy is an ended session in the same directory with the same agent command, marked `awaitingAgent` until its first agent starts: its first line reads "Copied from *source*" (which opens the source), and its dock and composer say "No agent attached yet" with the `botdepot attach --continue <copy>` command. On that attach the server refines the fork point from the source (`refineForkSource`): the rewind point of the first source prompt after the copied timeline, or the whole ACP session when none follows yet, so a base that keeps being used still gives each copy its state at copy time; the point found at copy time stays when the source no longer knows. The adapter then opens the ACP session with `session/fork` (`ConnectAcpOptions.forkFrom`) instead of `session/new`, records it like any ACP session (which ends `awaitingAgent`), does not send the orientation again, and sets the saved config values; a notice says the agent continues from a fork. A failed fork starts a new session with a warning, like a failed continue. Claude Code forks a session another process created (probed); Kiro loads its fork next (`loadAfterFork`), and Pi forks inclusively by assistant message id (`_meta.jetbrains.air.fork`), giving all three rewind and session copy.
   - **Standalone lifecycle & policies**:
     - Standalone `botdepot serve` *(implemented via `dist/server.js`, serving built `dist/` SPA + WS/API without Vite dev mode)*.
     - Add configurable permission auto-approval policy engine (e.g., CEL rules over `toolCall.kind`, `title`, `rawInput`, and `cwd`).
   - **Rich MDX, build hygiene & testing**:
     - Shiki dual-theme syntax highlighting for fenced code blocks, `<Excerpt />`, `<DiffView>`, and `FileDrawer`, plus verbatim-vendored `<FileTree>`, `<Columns>` / `<Panel>`, and GitHub alert blockquotes from `yapparatus` and TeX math via `remark-math` + `temml` MathML *(implemented)*; remaining: optional `<Step>` focus validation on `draw_diagram` / MDX compile, and additional artifact kinds (e.g., `<Chart>`).
     - `"browserslist": ["defaults"]` in `package.json` keeps StyleX's Babel pass from walking up parent directories *(implemented)*.
     - Tests *(implemented)*: `pnpm test:unit` (`node --test`, mirroring `src/` in `tests/unit/`) and `pnpm test:browser` (Playwright against the mock agent and an isolated server per run); see `AGENTS.md`.

## Experimental Findings

### Diagram Upload Side-Channel Comparison (`agy acp` + `gemini-3.8-flash`)

Tested a forced 2-attempt retry (`rev=1` failing with `LABEL_OVERLAP`, `rev=2` succeeding) followed by `<Diagram id="request-flow" />` in the final reply:

| Approach | Time | Tool Calls | Permissions | Outcome |
|---|---:|---:|---:|---|
| **Zero-config dynamic stdio MCP (`session/new`)** | **10.5s** | **2** | 2 (auto-approvable) | **Selected.** Zero user config; typed JSON schema avoided shell quoting bugs and exploration overhead; went straight `rev=1 -> rev=2 -> <Diagram id="request-flow" />`. |
| **Watched Session Directory (`additionalDirectories`)** | 16.7s | 4 | 2 (`edit`) | Worked, but needed extra `read` calls for `diagnostics.txt` and carries async file-watcher timing risk. |
| **Local Node Helper (`server.json`)** | 26.6s | 6 | 6 (`execute`) | Worked, but the model spent 4 extra shell calls inspecting the script before trusting it; fragile multi-line shell quoting and unsafe to auto-approve arbitrary `execute`. |
| **Raw `node -e fetch("http://127.0.0.1:...")`** | 4.8s | 0 | 0 | **Refused** by the model's safety filter against calling raw localhost URLs in prompts. |

### ACP `session/new` MCP Transport Support

From the per-agent studies in `docs/acp-capabilities-<agent>.md`:

| Agent | `stdio` | `http` | `acp` (MCP-over-ACP) | Notes |
|---|---|---|---|---|
| **`agy acp`** (1.5.18, probed live) | **Yes** | No | No | `initialize` has no `mcpCapabilities`, so only `stdio` works. Advertises `_meta.antigravity.systemPrompt.append: true`. |
| **`kiro-cli acp`** (3.7.1, V3 engine) | **Yes** | **Yes** | No | Advertises `mcpCapabilities {http, sse}`; rejects `"type": "acp"`. Client servers apply only when a session is created or cold-loaded. |
| **`@agentclientprotocol/claude-agent-acp`** (0.113.0) | **Yes** | **Yes** | **Yes** | Supports `stdio`, `http`, `sse`, and `"type": "acp"` through `mcp/message`. |
| **`@openma/pi-acp`** (0.1.9) | **Yes** | **Yes** | No | Maps `mcpServers` into Pi's MCP extension; `sse` and `acp` servers are skipped with a diagnostic. Tools are deferred behind `tool_search`. |

`stdio` (`botdepot mcp`) is the only transport supported across all four agents.

### Agent compatibility

Each target agent's ACP surface is recorded in its own file, from code reading (and live probes for agy): `docs/acp-capabilities-agy.md`, `docs/acp-capabilities-kiro.md`, `docs/acp-capabilities-claude-code.md`, and `docs/acp-capabilities-pi.md`. Update the file when a change depends on behavior it does not record, and gate the behavior on capabilities, not agent names. The parts BotDepot's design depends on:

| | agy 1.5.18 | Claude Code (adapter 0.113.0) | Kiro CLI 3.7.1 (V3) | Pi (`@openma/pi-acp` 0.1.9) |
|---|---|---|---|---|
| Reopen without replay | `session/resume` | `session/resume` | `session/load` + `_meta.kiro.noReplay` | `session/resume` |
| `session/load` replay | messages, final tool calls; the model resets to the default | full, including thoughts and pre-compaction history | full, marked `_meta.kiro.replay` | full; no diffs or terminal output |
| `session/close` keeps history | yes | yes | yes | yes |
| Fork / rewind | no | `session/fork` at a `cursor_update` cursor | `session/fork` at `_meta.kiro.messageId` | `session/fork` at a message id (`_meta.jetbrains.air.fork`) |
| Clear context | `session/new` | `/clear` as text, or `session/new` | `session/new` | `session/new` |
| Steering mid-turn | second `session/prompt` | `_session/steering` (a second prompt queues instead) | `_session/steer`, or a second text-only prompt | `_session/steering`, or a second prompt |
| Steering feedback | none | none | `steering_queued` / `steering_injected` / `steering_cleared` | `session_info_update` queue snapshot |
| Usage | `usage_update` | `usage_update` with cost | none; `context_usage` percent, `session_usage` credits | `usage_update` with cost |
| Plans | none | `plan`, or `plan_update` when declared | none | none |
| Permission options | allow once, deny | allow once, allow always (when safe), reject once | all four kinds; "always" at session, workspace, or user scope | none for tools |
| Auto-approval | none | none | Approve for me (`approveForMe` option, opted in with `_meta.kiro.approveForMeOption`); approved calls carry `trustClassifierApproved` | none |
| Compaction | none | `/compact` command | `_kiro/session/compact`, and automatic at 80%; both send `summarization_completed` and forget earlier message ids | none |

Continuing an ended session uses the first row; `/clear` uses "Clear context"; steering uses its row; rewind uses the standard ACP path of its row, `session/fork` at a `cursor_update` cursor (Claude Code), the Kiro extension's message-id fork, or the Pi extension's inclusive assistant message-id fork (`_meta.jetbrains.air.fork`).

### Incremental Streaming MDX Benchmark (`@mdx-js/mdx@3.1.1`)

- Splitting streamed `agent_message_chunk` text into top-level blocks (respecting fenced code blocks and `<Component>...</Component>` JSX tags) and caching each settled block compiled **6 blocks across 15 chunks with exactly 6 compiles** (**0.5–6.3ms per block**).
- Per-block fallback (`format: "mdx"` -> `format: "md"`) kept prose containing bare generics (`Vec<T>`, `x < 5`, `{key: val}`) rendering cleanly without breaking `<Diagram id="request-flow" />` in the same message.


