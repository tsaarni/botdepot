# ACP capabilities: GitHub Copilot CLI (`copilot --acp`)

What GitHub Copilot CLI's ACP server supports, for BotDepot as an ACP client. Launch: `botdepot attach -- copilot --acp`.

- Read: `copilot` 1.0.122 (macOS arm64, Homebrew). The ACP server is native code in the binary; the bundled JS (`~/.copilot/pkg/<platform>/<version>/cli-main.js`) holds the TUI only. The source is closed.
- Method, on 2026-12-07: live probes over stdio with model `claude-haiku-4.5`, in an empty scratch directory with two files; plus `copilot help acp`, `copilot help environment`, `copilot help config`, and the bundled `changelog.json`. **Live** = observed on the wire, **[D]** = documented in `copilot help` or the changelog, **[I]** = inferred, **[T]** = seen in two BotDepot session timelines (`session.jsonl`) from 2026-12-08 to 2026-12-10, which record tool calls, config values, and usage after BotDepot's normalization; the Copilot version is not recorded there.
- Sign-in: the same as the terminal CLI (`copilot login`, or `COPILOT_GITHUB_TOKEN`/`GH_TOKEN`/`GITHUB_TOKEN`, or a BYOK provider). Without one, `session/new` fails [D].

## Summary for BotDepot

| Topic | Support |
|---|---|
| `session/load` | Live: replays user messages, agent messages (with `messageId`), tool calls with their final updates. No thoughts, `usage_update`, or title on replay. Restores the model |
| `session/resume`, `session/fork` | No (`-32601`); not advertised |
| `session/close` | Live: `{}`; later requests on the session fail with `-32602 Session ... not found` |
| `session/list` | Live: paged (`nextCursor`), honors `cwd` |
| `/clear` | No such command |
| `/compact` | Yes, as prompt text; reports "Compacted conversation history ..." as an `agent_message_chunk` without `messageId` (Live again on 1.0.124). BotDepot's `canCompact` is `false` because it has no compact hook for Copilot; `/compact` still reaches Copilot as an advertised slash command |
| Steering | A second `session/prompt` during a turn **aborts and restarts** the turn with both prompts. Already streamed text stays; the restarted turn streams a full new answer. No steering extension method |
| Usage | `usage_update {used, size}` before each model call; `PromptResponse.usage` with token counts, cumulative over the process's session. No cost. [T] `size` was 872000 with `claude-haiku-5.5` (`contextTier: long_context`) and 922000 with `mai-code-2-flash` |
| Plans | `plan` updates when the agent records todos (seen in plan mode, through BotDepot: "Plan 0/2"). Plan mode also writes `plan.md` under `~/.copilot/session-state/<id>/` with the edit tool and reports its path as an `Info:` chunk |
| Modes | `…/session-modes#agent`, `#plan`, `#autopilot` (full URL ids); `session/set_mode` and the `mode` config option both work. In `#autopilot`, Copilot ends turns with a `Task completion` tool call and an echoed summary chunk |
| Sub-agents | Live: streamed on the parent session, tagged `_meta["github.com/copilot"].agentId`; the report also lands in the sub-agent call's `content`. See [Sub-agents](#sub-agents) |
| Hooks | Live: Copilot runs user and repository hooks itself without a client opt-in; a `preToolUse` deny arrives as a failed tool call. See [Hooks](#hooks) |
| Config options | `mode`, `model` (30 models, `_meta.copilotUsage` multipliers), `reasoning_effort` (category `thought_level`, only for models that support it), `allow_all` (category `permissions`: `off`, `auto`, `on`), `contextTier` for eligible models [D] |
| Permissions | `allow_once`, `allow_always` (only when session-wide approval is allowed [D]), `reject_once` |
| Elicitation | `elicitation/create` form mode for `ask_user`, only when the client advertises `elicitation.form` [D]. No URL mode |
| MCP | stdio, http, sse. Starts each stdio server and runs `initialize` and `tools/list` during `session/new`, before any prompt (live 1.0.127, 2026-12-15) |
| System prompt | No `systemPrompt` capability and no `_meta` hook. Custom instruction files only (`COPILOT_CUSTOM_INSTRUCTIONS_DIRS`, `AGENTS.md`, `.github/copilot-instructions.md`) [D] |
| Title | `session_info_update.title` is the first prompt's text, cut at about 500 characters with `...`. No later generated title. `/rename <name>` sends `session_info_update {title: <name>}` |
| Persistence | `$COPILOT_HOME/session-state/<sessionId>/` (default `~/.copilot`); the directory name is the ACP session id. See [Session storage](#session-storage) |

## Live findings

### initialize

```json
{"protocolVersion":1,
 "agentCapabilities":{"auth":{"logout":{}},"loadSession":true,
   "mcpCapabilities":{"http":true,"sse":true},
   "promptCapabilities":{"image":true,"audio":false,"embeddedContext":true},
   "sessionCapabilities":{"close":{},"list":{}}},
 "agentInfo":{"name":"Copilot","title":"Copilot","version":"1.0.122"},
 "authMethods":[{"id":"copilot-login","name":"Log in with Copilot CLI",
   "_meta":{"terminal-auth":{"command":"<path>/copilot","args":["login"],"label":"Copilot Login"}}}]}
```

- No vendor `_meta` in `agentCapabilities` and none at the top level.
- [D] `clientCapabilities._meta["github.com/copilot"].interactive`: `true` marks a person-driven client. Every client other than first-party Copilot plugins is treated as automation unless it sets this. The classification is fixed when a session starts.
- [D] `clientCapabilities._meta["github.com/copilot"].events: [...]` subscribes to `github.com/copilot/sessionEvent` notifications (`assistant.turn_start`, `assistant.idle` with `data.aborted`, `session.idle`). Without it, none are sent.

### session/new

- Returns `{sessionId, models, modes, configOptions}`, then `available_commands_update` (built-in commands such as `compact`, `context`, `model`, `plan`, `usage`, plus the user's skills), then `config_option_update`.
- `session/set_config_option` returns the full `configOptions` and also sends `config_option_update`. Choosing a model without effort levels drops `reasoning_effort` from the list; setting it then fails with `-32602 This model does not support reasoning_effort configuration.`
- [T] A new session started with `model: claude-sonnet-5.5`, `reasoning_effort: medium`, `allow_all: off`. `contextTier` (value `long_context`) appeared only after switching to `claude-haiku-5.5`, not with `claude-sonnet-5.5` or `mai-code-2-flash`. All three `allow_all` values (`off`, `auto`, `on`) were recorded.
- Live (1.0.124, 2026-12-11): Copilot couples `allow_all` to `mode`. `session/set_config_option` `mode=#autopilot` returns `allow_all: on` in its result and in the `config_option_update`; `mode=#agent` returns `allow_all: off`.

### A turn with tool calls

Order: `session_info_update` (title = prompt text) → `usage_update` → `agent_thought_chunk`s → `tool_call` (`pending`) → `tool_call_update` (streamed `content`, then `completed` with `content` and `rawOutput`) → `usage_update` → `agent_message_chunk`s → `session/prompt` result.

- Shell: `kind: "execute"`, `title` = command line, `rawInput: {command, description}`. Output streams as `tool_call_update.content` text, final text ends with `<shellId: N completed with exit code N>`.
  - [T] `rawOutput: {content, detailedContent, contents: [{type: "shell_exit", shellId, exitCode, cwd, outputPreview}], structuredContent: {shellId}}`.
- Read: `kind: "read"`, `title: "Viewing <path>"`, `rawInput: {path}`, `locations`. `rawOutput.detailedContent` holds a pseudo-diff of the file.
  - [T] `rawInput` also has `view_range: [start, end]` for a partial read. A long path in the title is cut from the left (`Viewing ...arni/hobby/botdepot/src/server/agent-adapter.ts`). The file text is only in `rawOutput {content, detailedContent}`; there are no `content` items. A file over the size limit still completes, with `rawOutput.content` "File too large to read at once (90.0 KB). Consider using the rg tool to search within the file, or view with view_range to read specific sections."
- [T] File search: `kind: "read"`, `title: "Finding files matching <glob>"`, `rawInput: {pattern, paths}` (`paths` a single directory string), `locations: [{path: <directory>}]`, and a text `content` item starting `[glob: N path(s) under <dir>; grouped by directory]`.
- [T] Text search: `title: "Searching for '<pattern>'"` (pattern cut at about 26 characters with `...`), `kind: "read"` with `claude-haiku-5.5` and `"other"` with `mai-code-2-flash`, `rawInput: {pattern, paths: [...], output_mode, ...}` with grep-style flags such as `-n`, `-i`, `-C`, and `head_limit`. `locations` lists the searched paths; a text `content` item starts `[grep content: N matches across M file(s) ...]`.
- [T] Tool search: `kind: "search"`, `title: "tool_search_tool"`, `rawInput: {pattern, limit}` where `pattern` names tools (`botdepot-get_guide|botdepot-submit_artifact_source`), `rawOutput: {content, detailedContent, toolReferences: [<tool names>]}`. The model calls it to load MCP tools before their first use. BotDepot derives no `search` object from it.
- Edit and create: `kind: "edit"`, `content: [{type: "diff", path, oldText, newText}]` on the `tool_call` and the completing update.
  - [T] Create: `title: "Creating <path>"` (long paths cut from the left like reads), `rawInput: {path, file_text}`, `locations: [{path}]`, diff `oldText: ""`, `rawOutput: {content: "Created file <path> with N characters", detailedContent: <git-style diff>}`.
- [T] `toolCallId` follows the model's provider: `toolu_...` with Claude models, `call_...` with `mai-code-2-flash`. Several tool calls of one step start in the same millisecond and run in parallel.
- `session/request_permission`: its `toolCall` has its own `title` ("Edit file", "Create file") and `rawInput: {fileName, diff}`, different from the `tool_call` it gates. Options: `{optionId:"allow_once",kind:"allow_once"}`, `{optionId:"allow_always",kind:"allow_always"}`, `{optionId:"reject_once",kind:"reject_once"}`.
- On reject: `tool_call_update {status:"failed", rawOutput:{code:"rejected"}}`, then the notice chunk "Info: Operation cancelled by user", and the turn ends with `end_turn`.
- `agent_message_chunk` and `agent_thought_chunk` carry `messageId`. Copilot's own notices are `agent_message_chunk`s **without** `messageId`, such as `Info: Operation cancelled by user`, `Info: <path of plan.md>`, `Info: <path>` for a file the edit tool creates under `~/.copilot/session-state/<id>/files/` in agent mode [T] (sent just before the create `tool_call`), and `Compacted conversation history and removed 16 messages and 1,092 tokens.`

### Slash command output and MCP tools

- `/context`, `/usage`, and `/rename` answer at once without a model call. Each output is one `agent_message_chunk` without `messageId` and without an `Info: ` prefix, often multi-line (`/context` draws a text chart). `/rename Probe five` also sends `session_info_update {title: "Probe five"}`.
- An MCP tool from a stdio server named `botdepot`: the `tool_call` has `title: "botdepot-get_guide"`, `kind: "read"`, `rawInput` = the tool arguments. The permission request has `title: "get_guide"`, `kind: "other"`, the same `rawInput`, and no server name, with the usual three options.
- [T] MCP tool calls are titled `<server>-<tool>`. `kind` was `read` for `get_guide` and `other` for `send_message`, `submit_artifact_source`, `submit_artifact_file`, and `save_picture`. `rawOutput` is `{content, detailedContent, contents: [{type: "text", text}]}` and the result text is also a `content` item. A call with a `path` argument carries `locations: [{path}]`. A tool error ends `failed` with `rawOutput: {message: "MCP server 'botdepot': <error text>", code: "failure"}` and no `content`.

### Autopilot mode (`Task completion`)

Observed through BotDepot on 2026-12-08 (`copilot` 1.0.122):

- In `…/session-modes#autopilot`, Copilot keeps the model in an autonomous loop until it calls an internal `task_complete` tool.
- Over ACP, that call arrives as `tool_call` with `title: "Task completion"`, `kind: "other"`, and no `rawInput`, completes within a few milliseconds, and is followed by an `agent_message_chunk` echoing `task_complete`'s `summary` argument.
- When the model already wrote its full reply (such as MDX with `<Diagram />`) before calling `task_complete`, the `Task completion` tool call would split the turn and fold the real reply away behind the terse summary. BotDepot's Copilot extension hides `Task completion` calls and suppresses the echoed summary when the turn already produced a reply after the last real tool call (keeping the summary when no earlier reply exists).

### Sub-agents

Observed live on 2026-12-10 (`copilot` 1.0.124), one synchronous sub-agent:

- The sub-agent call is a `tool_call` with `kind: "other"`, `title` = its description, `rawInput {description, prompt, agent_type, name, mode: "sync"}`, and no `_meta`. Its completing `tool_call_update` holds the sub-agent's report in `content` and in `rawOutput {content, detailedContent}`.
- Between that call's start and completion, the sub-agent's own `tool_call`/`tool_call_update` and `agent_message_chunk`s arrive on the parent's `sessionId` with `_meta["github.com/copilot"].agentId: <uuid>` and their own `messageId`. The report thus arrives twice: as tagged message chunks and in the sub-agent call's `content`. No thoughts were streamed, so whether they carry the tag is not known.
- The parent's own updates have no `agentId`. Nothing on the sub-agent call names the `agentId`, so parallel sub-agents cannot be matched to their calls [I].
- BotDepot's Copilot extension drops tagged `agent_message_chunk`s and `agent_thought_chunk`s. BotDepot has no sub-agent view: the sub-agent's tool calls show among the parent turn's steps.

### Hooks

Observed live on 2026-12-10 (`copilot` 1.0.124, `claude-haiku-4.5`) through BotDepot's `connectAcpAgent`, with repository hooks in `.github/hooks/probe.json` (`sessionStart`, and `preToolUse` printing `{"permissionDecision":"deny"}` for a path containing "blocked"). Hook files, events and the hook response format are in `copilot help hooks` [D].

- Copilot runs the hooks itself under `--acp`. The client sends no opt-in, and no hook request reaches the client.
- `sessionStart` ran once, and `preToolUse` ran for each of the three tool calls (`create`, `create`, `bash`).
- The denied call arrives as `tool_call_update {status:"failed", rawOutput:{message:"Denied by preToolUse hook: <reason>", code:"denied"}}`. No permission request is sent for it.
- Repository hooks ran in a folder missing from Copilot's trusted folders, with `COPILOT_ALLOW_ALL` unset. So folder trust seems not to gate them under `--acp` [I]; only one folder was tested.

### Steering (second prompt during a turn)

Prompt A ("write 1 to 500") was sent, then prompt B ("also write banana") 5 s later while A was streaming:

- Copilot emitted `Info: Operation cancelled by user` at once, then a new turn started whose thoughts and answer covered both prompts. The part of A's answer already streamed is not withdrawn; the new answer repeats it in full.
- Both requests resolved together when the restarted turn ended: A with `stopReason: "cancelled"`, B with `end_turn`.
- B is not echoed. On `session/load` it is replayed as its own `user_message_chunk`.
- [D] 1.0.120: "Enter steers the first prompt's turn" in the TUI; the ACP behavior above is the same abort-and-restart.

### Cancel

`session/cancel` 2.5 s into a turn: `Info: Operation cancelled by user` chunk, then `{stopReason:"cancelled"}` within milliseconds.

### session/load, list, close

- `session/load` in a new process returns `{models, configOptions, modes}` (no `sessionId`), replays the history, then sends `config_option_update` and `available_commands_update`. The model chosen before is restored.
- Cancelled turns replay only the user message; the partial answer and notices are not stored.
- Unknown session: `-32002 Resource not found: Session <id> not found`.
- `session/list` without `cwd` returned 50 sessions and a `nextCursor`; with `cwd` only that directory's sessions.

### Instructions

- No standard `systemPrompt` and no `_meta` route. Prepending instructions to the first prompt works, but the session title then becomes the instructions text (cut at about 500 characters).
- [D] `COPILOT_CUSTOM_INSTRUCTIONS_DIRS` adds directories searched for custom instruction files. Untested.

## Session storage

Read from disk on 2026-12-08 (1.0.122). `COPILOT_HOME` moves everything below; it defaults to `~/.copilot` [D].

- `session-state/<sessionId>/`: one directory per session, named by the ACP session id. Not removed by `session/close`.
  - `events.jsonl`: the session log that `session/load` replays. One JSON event per line: `session.start`, `system.message`, `user.message`, `assistant.turn_start`/`turn_end`, `assistant.message`, `tool.execution_start`/`complete`, `permission.requested`/`completed`, `session.model_change`, `session.usage_record`, `session.error`, and others.
  - `workspace.yaml`: `id`, `cwd`, `client_name` (`botdepot` for sessions BotDepot started), `name` (the title: the first prompt's text, so BotDepot's instructions when they lead it), `user_named`, `summary_count`, `fork_count`, `created_at`, `updated_at`.
  - `checkpoints/index.md`, `files/`, `research/`, and `plan.md` in plan mode.
  - `inuse.<pid>.lock` / `inuse.<pid>.hold`: present while a Copilot process holds the session.
- `logs/process-<ms>-<pid>.log` per process and `logs/session-<id>.log` per session.
- Agent errors are logged as `session.error` events. Example: a turn that ends with no text gets `{"errorCode":"empty_turn","message":"No response was returned. Send your message again to retry."}`, and the same text reaches the client as agent message text, `Error: No response was returned. ...`, so BotDepot shows it as the agent's reply. Prompts must not ask Copilot to end a turn without text.

## External sources

Read on 2026-12-07. They agree with the live findings above.

- [ACP server reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server) (public preview): stdio by default, or TCP with `--port` (binds `127.0.0.1`). `--available-tools`, `--excluded-tools`, and `--effort` apply to the whole server, not per session. Slash commands are prompt text; informational ones (`/context`, `/usage`, `/session info`) answer without a model call. `/diff`, `/resume`, `/theme`, `/settings`, `/login`, `/help`, `/tasks`, and `/undo` do not work over ACP; a command not in `available_commands_update` goes to the model as text. No mention of fork, resume, system prompt, or steering.
- [copilot-cli#4555](https://github.com/github/copilot-cli/issues/4555): `session/prompt` aborts the running turn first, with no client `session/cancel`. Closed in November 2026 after a maintainer said fixes shipped in 1.0.89, but a user still reproduced it on 1.0.105. Changelog 1.0.107: prompt and cancel now stop only the active turn and keep background tasks and shells running.
- [cuihuibot/happier#20](https://github.com/cuihuibot/happier/issues/20) (third party, 1.0.86): a mid-turn `session/prompt` also abandons a running tool call. No ACP way to queue a message without aborting was found; only the non-ACP Copilot SDK (`session.send({mode: "immediate"})`) steers without an abort.
- [copilot-cli#3256](https://github.com/github/copilot-cli/issues/3256): open feature request to advertise and implement `session/fork` (the TUI has `/fork`).
- [djosh34/copilot-cli#78](https://github.com/djosh34/copilot-cli/issues/78) (third-party reading of 1.0.105 binary strings): no `sessionCapabilities.systemPrompt` and no `_meta` key that adds model text. Under ACP Copilot builds the whole prompt itself, with `AGENTS.md`, custom instructions, skills, and user settings, but without the TUI's "You are the GitHub Copilot CLI" preamble.
- [orka-agents/orka#812](https://github.com/orka-agents/orka/issues/812) (third party, 1.0.96): no `session/resume`. `session/load` reopens `$COPILOT_HOME/session-state/<id>/events.jsonl` without a model call, and each load appends about 38 KB of `system.message` to that log.
