# ACP capabilities: Pi (`@openma/pi-acp`)

What the Pi ACP adapter supports, for BotDepot as an ACP client. Launch: `botdepot attach -- npx -y @openma/pi-acp`.

- Read: `@openma/pi-acp@0.1.9` (github.com/openma-ai/pi-acp), source recovered from the npm tarball's source maps. Paths such as `acp/agent.ts:356` are relative to the package's `src/`.
- Pi itself: `@earendil-works/pi-coding-agent` 1.7.0 (peer range `>=1.3.0 <2`), runs in-process through Pi's SDK (`createAgentSessionRuntime`, `SessionManager`); it does not spawn `pi --mode rpc`.
- Static code read on 2026-11-29; section 7 was run live. "CONFIRMED" means read in code, "INFERRED" means reasoned from code.
- "Observed in BotDepot timelines" marks facts seen in two BotDepot sessions launched with `npx -y @openma/pi-acp` between 2026-12-09 and 2026-12-11 (startup banner: `pi v1.7.0 via openma-pi-acp v0.1.9`). Timelines hold BotDepot's normalized records, not raw ACP traffic, and show only the final state of each tool call.
- Outside BotDepot, `npx -y @openma/pi-acp` exits with "could not find a @earendil-works/pi-coding-agent installation" unless `PI_ACP_PI_PACKAGE_DIR` points at Pi's package (`~/.pi/agent/install/releases/$(cat ~/.pi/agent/install/current-version)/node_modules/@earendil-works/pi-coding-agent`). BotDepot sets it (`src/server/agent/agent-commands.ts`).
- The other Pi adapter, `pi-acp` (github.com/svkozak/pi-acp, spawns `pi --mode rpc`), supports only `session/list`, `session/load` (text-only replay), and `session/delete`. Prefer `@openma/pi-acp`.

## Summary for BotDepot

| Topic | Support |
|---|---|
| `session/load` | Full replay: user, assistant, thoughts, tool calls with results, compaction summaries. No diffs or terminal output on replay. |
| `session/resume`, `session/close`, `session/delete`, `session/list` | Yes |
| `session/fork` | Whole session, or inclusive up to one assistant message through `_meta.jetbrains.air.fork` |
| Session cursors (`cursor_update`) | No |
| `/clear`, `/new` | No; a new session (`session/new`) is the way to clear context |
| `/compact` | Built-in slash command; emits `compaction_update`, which BotDepot shows as a notice once completed or failed |
| Slash commands | `available_commands_update` with built-ins, extension commands, prompt templates, and `skill:<name>`; built-ins run without a model turn |
| Steering | Yes: `_session/steering` extension method, or a second `session/prompt` during a turn. Reported only as `session_info_update` `_meta.pi.event: "queue"` snapshots |
| Usage | `usage_update {used, size, cost?}`; `PromptResponse.usage` with token counts. No account quota or rate-limit reporting |
| Permissions | None for tools; Pi has no approval step |
| Modes, plans | No `modes`, no `plan` updates |
| MCP | stdio and http; tools are deferred behind `tool_search`. Starts each stdio server and runs `initialize` and `tools/list` during `session/new`, before any prompt (live 0.1.9 with Pi 1.9.0, 2026-12-15) |
| Sub-agents | None built in; only through an extension tool. Live with Pi's example `subagent` extension: one tool call whose `content` streams the sub-agent's progress, with the report in `rawOutput`. See [Live: sub-agents and hooks](#7-live-sub-agents-and-hooks) |
| Hooks | No hooks file; extensions subscribe to events. A `tool_call` handler returning `{block:true, reason}` arrives as a failed tool call |

## 1. initialize (acp/agent.ts:322-389)
Response (CONFIRMED):
- protocolVersion: client's if integer in [1, PROTOCOL_VERSION), else PROTOCOL_VERSION (:349-354).
- agentInfo: `{name:"openma-pi-acp", title:"pi (OpenMA ACP)", version: pkg version}` (version.ts:25-27).
- agentCapabilities:
  - `loadSession: true`
  - `promptCapabilities: {image:true, audio:false, embeddedContext:true}`
  - `mcpCapabilities: {http:true, sse:false}`
  - `sessionCapabilities: {list:{}, delete:{}, fork:{}, resume:{}, close:{}, additionalDirectories:{} (only if additionalDirectoriesSupported() probe passes, workspace-scope.ts:66-92)}`
  - `auth: {logout:{}}`
  - `_meta` = deep merge of: `pi: {version, piVersion, delegation:{readTextFile,writeTextFile,terminal}}` (meta.ts piMeta), `authStatus: {}` (presence = pushes `_auth/status_update`), and `jetbrains.air.fork: {version:1, inclusive:true}` (fork-capability.ts:15-18).
- authMethods: buildAuthMethods (acp/auth.ts:81-140), in order:
  1. `pi-terminal-login` type "terminal", args ["--terminal-login"] if `auth.terminal===true` or `_meta["terminal-auth"]===true` (+ `_meta["terminal-auth"]` launch spec when that meta was sent).
  2. `gateway` (only if `clientCapabilities.auth._meta.gateway===true`).
  3. `oauth:<provider>` for each provider with OAuth, only if client has elicitation url OR form.
  4. `api-key:<provider>` for providers with apiKey auth that are featured (anthropic, openai, google, openrouter, xai, groq, mistral, deepseek, moonshot, zai, minimax) or already configured; `_meta["api-key"]={provider}`.
- Top-level response `_meta: {steering:{supported:true}}` (:384). Note: it is on InitializeResponse._meta, not agentCapabilities._meta.
- Schedules an `_auth/status_update` notification after the response (:387).

clientCapabilities read (CONFIRMED, :323-342):
| Field | Effect |
|---|---|
| `_meta.terminal_output === true` / `_meta.terminal_output_delta === true` | shell tool calls get Zed/Codex display terminal: `tool_call.content=[{type:"terminal",terminalId:<toolCallId>}]`, `_meta.terminal_info`, deltas in `_meta.terminal_output[_delta]`, `_meta.terminal_exit` (translate.ts:106-108, 499-516, 576-590, 646-661). Ignored if client terminal delegation is active. |
| `fs.readTextFile`, `fs.writeTextFile`, `terminal` (all true) | delegation (unless `--no-delegation`): pi read/edit/write ops go through `fs/read_text_file`, `fs/write_text_file`; `bash` replaced by client terminal (delegation.ts:23-29, 57-130). Client `terminal/create` is called (delegation.ts:129). Tool call then carries `content:[{type:"terminal",terminalId}]`. |
| `elicitation.form` | extension UI select/confirm/input/editor use `elicitation/create` mode form; OAuth login can use forms (ui-context.ts). |
| `elicitation.url` | OAuth login URL + loopback API-key page via URL elicitation. |
| `session.configOptions.boolean` | `auto_compaction` is a `boolean` config option; else a select on/off (config-options.ts:127-139). |
| `auth.terminal` / `_meta["terminal-auth"]` / `auth._meta.gateway` | advertise those auth methods. |
Nothing else is read (no `_meta` for steering etc.).

## 2. Methods handled
Client -> agent requests (acp/agent.ts):
| Method | Notes |
|---|---|
| `initialize` | above |
| `authenticate` | methodId `api-key:<p>` (key in `_meta["api-key"].apiKey`, or URL-elicit loopback page if absent), `oauth:<p>` (elicitation flow, needs request id), `gateway` (`_meta.gateway {baseUrl, headers?, providerName?, models?}` -> models.json), `pi-terminal-login` rejected -32602. Result `_meta.pi {auth:{provider,kind}, authStatus}` (:400-403, 438ff). |
| `logout` | `_meta.pi.logout = {provider}` or `{all:true}`; default = current session's provider. Result `_meta.pi {logout:{cleared}, authStatus}`. |
| `session/new`, `session/load`, `session/resume`, `session/fork` (`unstable_forkSession`), `session/list`, `session/delete`, `session/close` | section 3 |
| `session/prompt` | section 4/5 |
| `session/set_config_option` | ids `model`, `thinking`, `auto_compaction` (agent.ts:1031-1061). Others -> invalid params. Model change rejected while a turn runs. Returns full `configOptions`. |
| `session/set_mode` | NOT implemented (no modes). Not in Agent class. |
| ext `_session/steering` | section 5 |
| ext `_pi/trust_project` `{sessionId, remember?}` -> `{trusted:true}` | loads project `.pi/` resources, republishes commands |
| ext `_pi/add_directory` `{sessionId, path}` -> `{additionalDirectories}` | max 16 roots |
| ext `_pi/emit_event` `{sessionId, channel, data?}` -> `{}` | inject on extension event bus |
| ext `session/set_model` `{sessionId, modelId}` -> `{}` | legacy alias; publishes config_option_update |
| other ext | `RequestError.methodNotFound` |
Client -> agent notification: `session/cancel` (:~1004-1010; unknown session silently ignored).

Agent -> client requests (CONFIRMED by grep for conn.*):
- `session/request_permission` - ONLY from extension UI fallback (select/confirm) when client lacks form elicitation (ui-context.ts:84-102, 130-162). Never for normal tool use.
- `elicitation/create` (form: ui-context.ts:68-82; url/form for auth: auth-interaction.ts:104,120; auth-loopback.ts:124) and `elicitation/complete` (completeElicitation).
- `fs/read_text_file`, `fs/write_text_file` (delegation.ts:61,69), `terminal/create` (delegation.ts:129; other terminal/* via the handle, same file).
Agent -> client notifications:
- `session/update` (all kinds, section 4).
- ext notification `_auth/status_update` `{authStatus:{kind:"none"|"authenticated",label,providers:[{providerId,name,kind,label?,subscription?}]}}` (auth-status.ts, agent.ts:165). Pushed after initialize, authenticate, logout, when changed.

## 3. Session lifecycle
- Session objects: one `PiAcpSession` per ACP session in `Map` (agent.ts:106) - many concurrent sessions per connection, each its own Pi `AgentSessionRuntime` in-process (session.ts:333). Pi ids = ACP ids (`sessionManager.getSessionId()`, session.ts:250).
- Persistence: Pi's own JSONL store (`~/.pi/agent/sessions/**`, or `--session-dir` / `PI_ACP_SESSION_DIR`, or pi settings `sessionDir`) (sessions-index.ts header, agent.ts:175-182). Not a separate store. Pi is shared with the terminal pi CLI.
- `session/new` params: `cwd` (absolute, must exist, :1137-1140 validateCwd), `mcpServers`, `additionalDirectories?`, `_meta` (`pi.restoreAdditionalDirectories` only matters if omitted). Fails with auth_required (-32000, `data.authMethods`) if no usable model/creds; the empty session file is deleted (:~725-741).
  Returns `{sessionId, configOptions, _meta.pi:{sessionFile, diagnostics, extensions, additionalDirectories, additionalDirectoriesEnforced}}`. NO `modes`, NO `models` field.
  After return (setTimeout 0 + void): `available_commands_update`, and unless quiet, a startup banner as `agent_message_chunk` (agent.ts:308-316, startup-info.ts).
  Observed in BotDepot timelines (2026-12-09): the banner arrives as one agent message before any prompt: `**pi v1.7.0** via openma-pi-acp v0.1.9`, then `**Context**` (AGENTS.md paths), `**Skills**`, `**Prompts**` (`/name` templates), `**Extensions**` (file paths), and `**Model**` (`provider/model · thinking <level>`) lists. A second session (2026-12-10) recorded no banner.
- MCP mapping (mcp.ts:82-100): stdio `{command,args,env}` -> pi MCP config `exposure:"deferred"`; `type:"http"` -> `{type:"http",url,headers}`; `sse` and `acp` rejected with a diagnostic (not an error). Names sanitised to `[A-Za-z0-9_-]`, deduped. Loaded as hidden pi extensions (tool-search + mcp + `acp-mcp`); tools named `mcp__<server>__<tool>`, deferred (found via `tool_search`, so client first sees tool_call for them after search). Observed in BotDepot timelines (2026-12-10): the model's first tool call was `tool_search`, whose result text was "Loaded 5 tools. They are available from your next call:" followed by `mcp__botdepot__*` names; the MCP tool calls followed. Env/header values escaped to be literal. Registration is in-memory per session; mcp.json not read.
- configOptions (config-options.ts:54-142):
  | id | type | category | values |
  |---|---|---|---|
  | `model` | select (flat, or grouped by provider if >1 provider) | `model` | value `provider/modelId`, name = model.name, description `provider · id`; only present if there are models |
  | `thinking` | select | `thought_level` | pi `getAvailableThinkingLevels()` (off/minimal/low/medium/high/xhigh... per model); only if model supports thinking and >=2 levels |
  | `auto_compaction` | boolean (if client has `session.configOptions.boolean`) else select on/off | `model_config` | current = pi autoCompactionEnabled |
  Observed in BotDepot timelines (2026-12-09 to 2026-12-11): `model` values `deepseek/deepseek-flash` and `xiaomi/mimo-v2.6-flash`, `thinking` values `low` and `high`, and `auto_compaction` as the select value `on` (BotDepot does not send `session.configOptions.boolean`).
  Model/thinking changes are persisted to pi global settings (`persist:true`, session.ts:600,610; docs/metadata.md).
- `session/load` (:~742-767): needs session in pi store (`unknown session` -> -32602). Closes an existing live session of that id and reopens. Calls `replayHistory()` then `flush()` before responding. Response: `{configOptions, _meta.pi{...}}`. `cwd` from request is used (not stored cwd). `mcpServers`/`additionalDirectories` from request.
  Replay (history.ts, session.ts:578-592), walks pi's compaction-aware branch `buildContextEntries()`:
  - user -> `user_message_chunk` per block (text, image) - no messageId
  - assistant -> `agent_thought_chunk`, `agent_message_chunk` (with `messageId` `<parentEntryId>:<ordinal>`), `tool_call` (status pending, rawInput, name, kind, locations); error/aborted -> empty chunk with `_meta.pi {event:"assistant_message",stopReason,error}`
  - toolResult -> `tool_call_update` (completed/failed, text/image content, `rawOutput {content,details,isError}`); NO diff content, NO terminal content on replay
  - bashExecution -> synthetic `tool_call` + update
  - compaction entry -> `compaction_update {compactionId:"compaction-<entryId>", status:"completed", summary:[text], _meta.pi.tokensBefore}`
  - branch_summary -> `session_info_update _meta.pi {event:"branch_summary"}`
  - custom_message/custom -> `session_info_update _meta.pi {event:"custom_message"|"custom_entry",...}`
  - then once `session_info_update _meta.pi {event:"prompt_usage", usage}` (sum of all usage) and a `session_info_update {title, updatedAt}`.
  Not replayed: per-message usage_update, thinking when empty, file diffs, tool terminal output, queue state, config (returned in response). Replayed `updatedAt` is now(), not stored.
- `session/resume` (:~774-796): same open without replay; `reason:"resume"`.
- `session/list`: params `cwd?`, `cursor?`. Uses Pi `SessionManager.list(cwd)`/`listAll()`; sorted by modified desc; page size 100; cursor = decimal string offset; `nextCursor` null at end. SessionInfo `{sessionId, cwd, additionalDirectories, title?, updatedAt}`; title = pi session name or first line of first message (80 chars) (sessions-index.ts:25-35).
- `session/fork` (:~800-845): params `sessionId`, `cwd`, `mcpServers?`, `additionalDirectories?`, `_meta.jetbrains.air.fork`.
  - Without meta: whole-session fork, `SessionManager.forkFrom(file, cwd)` -> new id.
  - With `_meta.jetbrains.air.fork = {version:1, messageId (non-empty), messageFingerprint? ("sha256:<64hex>" of assistant text blocks), messageOccurrence? (>=1, default 1)}`: inclusive fork - locate assistant entry (by `<parent>:<ordinal>` id or entry id, strip `:segment:N`; fingerprint mismatch rejects id; fall back to fingerprint search), strip trailing toolCall blocks from that message, `createBranchedSession(entryId)`. Invalid meta -> -32602 (no fallback); not found -> -32602 with `data.messageId`. Only completed assistant messages (with stopReason) are forkable.
  - Response `{sessionId, configOptions, _meta.pi{sessionFile, forkedFrom, extensions, ...}}`. Source session left untouched; live or stored source both OK. Fork does not replay.
- `session/close`: aborts, disposes runtime, drops from map; unknown id is a silent no-op. Bumps open-generation to cancel in-flight opens.
- `session/delete`: closes if live, deletes the pi JSONL file.
- Any method taking a sessionId (`prompt`, `set_config_option`, ext) on a non-live id auto-restores from pi store via `requireOrRestore` (agent.ts:222-238; no mcpServers on restore). `cancel` does NOT restore.

## 4. session/update kinds emitted (CONFIRMED by grep of `sessionUpdate:`)
`agent_message_chunk`, `agent_thought_chunk`, `user_message_chunk` (replay only), `tool_call`, `tool_call_update`, `usage_update`, `compaction_update`, `available_commands_update`, `config_option_update`, `session_info_update`. NOT emitted: `plan`, `current_mode_update`, `user_message_chunk` in live turns.
- Streaming text/thought chunks carry `messageId` = `<parentEntryId>:<ordinal>` (message-id.ts), noted at assistant message_start (session.ts:504-511). Observed in BotDepot timelines (2026-12-10): a fork point id `12e8efcb:1`, taken from such a `messageId`. At assistant `message_end`: `usage_update {used,size,cost?{amount,currency:"USD"}}` (used = input+cacheRead+cacheWrite+output of that message; size = model contextWindow; only if both known; observed live on 0.1.9 / pi 1.7.0: `cost.amount` is per-message rather than cumulative session cost, so clients must sum it) then an empty-text `agent_message_chunk` with `_meta.pi {event:"assistant_message", stopReason, model}` (translate.ts:426-463).
- Observed in BotDepot timelines (2026-12-10 to 2026-12-11): BotDepot wrote one `usage` record per turn, with `size` 1048576 for `xiaomi/mimo-v2.6-flash` and `used` growing per turn (12754, 14741, 17031). BotDepot sums the per-message cost; its cumulative totals grew 0.00292, 0.00385, 0.00641 USD.
- Usage: also on `PromptResponse.usage` `{totalTokens,inputTokens,outputTokens,thoughtTokens?,cachedReadTokens?,cachedWriteTokens?}` accumulated per prompt (translate.ts:148-159; agent.ts prompt end). No account quota, credits, or rate-limit reporting (no RPC method, `_meta` field, or `/usage` command; `/status` only reports local session/model state).
- Plans: none. Pi has no plan primitive here.
- config_option_update: sent after builtin `/model`, `/thinking`, `/autocompact`, `/reload`, legacy `session/set_model`. NOT sent after `session/set_config_option` (response carries configOptions).
- compaction: pi `compaction_start`/`compaction_end` -> `compaction_update {compactionId:"compaction-<msgSeq>-<n>", status:in_progress|completed|failed|cancelled, summary?:[text], error?, _meta.pi{reason,tokensBefore}}` (translate.ts:193-221). `/compact` runs through the builtin path and returns a plain text agent message with the summary (builtin-commands.ts:115-124) - and pi also emits compaction events into the session subscriber, so both can appear (INFERRED).
- session_info_update variants: `{title, updatedAt}` (pi session name changes, /name, ext setTitle); `_meta.pi.event` in: `queue`, `auto_retry` (phase start/end; also an italic `agent_message_chunk` notice with `_meta.pi.notice:"auto_retry"`), `file_changes {files:[{path,kind,added,removed}]}` at turn end, `failure {kind,message}`, `custom_message`, `custom_entry`, `extension_event`, `extension_error`, `status`, `widget`, `editor_text`, `prompt_usage` (replay), `branch_summary`. Extension `notify` -> `agent_message_chunk` with `> ` quoted text + `_meta.pi.notify`.
- tool_call fields (translate.ts:471-497): `toolCallId`, `title`, `name` (non-standard but present), `kind`, `status`, `rawInput`, `locations`, `content` (terminal only), `_meta` (`pi.extension` owner, `pi.parentToolCallId`, terminal_info).
  Kind mapping (tool-facts.ts:62-107): bash/powershell->execute; read->read; write/edit->edit; grep/find/ls->search; MCP/other by regex -> search/fetch/delete/move/think/execute/other. Locations: path (abs) from args, + line for edit (unique oldText match) and `firstChangedLine` on completion.
  Observed in BotDepot timelines (2026-12-10 to 2026-12-11), final state of each call, all `completed`:
  | Tool | `title` | `kind` | `rawInput` keys | `rawOutput` | `content` | `locations` |
  |---|---|---|---|---|---|---|
  | bash | the command line itself | `execute` | `command` | `{content:[text], structuredContent:{output, truncated, exit_code, wall_time_seconds}}` | fenced ```` ```sh ```` text | none |
  | read | `Read <absolute path>` | `read` | `path`, `limit` | dropped by BotDepot (large, content present) | text | `[{path}]`, no `line` |
  | `tool_search` | `tool_search '<query>'` | `search` | `query` | dropped by BotDepot | text | none |
  | MCP tool | `<server>: <tool>`, e.g. `botdepot: get_guide` | `other` (for `get_guide`, `submit_artifact_source`) | the MCP tool's arguments | `{content:[text], details:{server, tool}, structuredContent}` | text | none |
  The bash `rawOutput` has no `details` key. The other session's banner, on the same machine and cwd a day earlier, listed user extensions including `nono-sandbox.ts`, so this shape may come from an extension rather than Pi's built-in `bash`. No `edit` or `write` calls, `diff` content, or `failed` statuses were recorded.
  Statuses: pending (streamed args) -> in_progress (execution start) -> completed/failed. `tool_call_update` carries `rawOutput` = whole pi result. Edit/write completion has `content:[{type:"diff", path, oldText?, newText, _meta.pi{fileChange,diffStats}}]` built by reading the file before/after (full file text, not hunks); else text (pi's diff text for edits). Images in tool results -> image content. Shell output: fenced ```sh text, or terminal meta/terminal content (above).
- available_commands_update (commands.ts): builtins (status, model, thinking, compact, autocompact, name, rename, session, export, tools, skills, steering, follow-up, queue, bash, reload, changelog) with `input.hint` for those with args and `_meta.commandAction {kind:"setConfigOption",configId,presentation:"state"}` for model/thinking/autocompact; then extension commands (`invocationName`, `_meta.pi{source:"extension",path}`); prompt templates (`input.hint`=argumentHint, `_meta.pi.source:"prompt"`); skills `skill:<name>` (hint "instructions for the skill", `_meta.pi.source:"skill"`) if pi setting enableSkillCommands. Deduped by name, builtins win. /login and /logout never advertised. Republished on `/reload`, `_pi/trust_project`, extension reload.
- Slash handling in `session/prompt` (agent.ts:~1000-1070, parseSlashCommand regex `^/([A-Za-z0-9][\w:.-]*)(?:\s+...)?$`, only when no images):
  - `/login`, `/logout`: one agent message "isn't available over ACP", `end_turn`.
  - builtin: if a turn is running only `status`, `queue`, `session` run; others reply "unavailable while a turn is running" with `end_turn`. Runs without a model turn; reply is `agent_message_chunk`; `end_turn`. `/bash` emits its own tool_call/tool_call_update.
  - anything else goes to pi `session.prompt()`, which itself runs extension commands (handled, no turn) and expands `/skill:x` and prompt templates.

## 5. Steering / mid-turn messages (most important)
CONFIRMED:
- Capability flag: `InitializeResponse._meta.steering.supported = true` (agent.ts:384). Means the `_session/steering` extension method exists and a concurrent `session/prompt` is also accepted. The flag itself carries no other options; the request-side `_meta.steering.idleBehavior:"promptRequired"` is only a comment (agent.ts:~1090) - idle always returns promptRequired regardless of that meta.
- `_session/steering` (ext request, `extMethod`): params `{sessionId, prompt: ContentBlock[], _meta?}`. Prompt converted via convertPrompt (text, resource_link, text resource, image; audio/binary resource -> -32602; note: no model image-capability check here, unlike prompt). Empty -> -32602 "empty prompt". If no turn running -> `{outcome:"promptRequired", reason:"noRunningTurn"}` and NOTHING is started. If running -> `session.steer(text, images)` -> pi `AgentSession.steer` -> returns `{outcome:"injected"}`. Errors (e.g. text is an extension command; pi throws on `steer` for extension commands) -> -32603 "steering failed: ...".
- Concurrent `session/prompt` while a turn is running (session.ts:627-640): `prompt()`:
  - if `inflight.settlement` already set (turn finished, flushing) -> waits for settlement, then runs as a new normal prompt;
  - else if inflight -> `await this.steer(text, images); return "end_turn"`. So a second `session/prompt` returns immediately with `stopReason:"end_turn"` and no usage, while the original prompt request stays pending and later resolves with the real stop reason covering the entire turn including the steered text. The second prompt's response is NOT the response to the steered content.
  - Builtin slash commands bypass this (status/queue/session run immediately; others refused with end_turn).
- Pi semantics (pi 1.7.0 agent-session.js:1871-1915): `steer()` pushes text to `_steeringMessages`, emits `queue_update`, `agent.steer(msg)`. Delivery: after the current assistant message's tool calls finish and before the next LLM call. Extension commands throw. `/skill:` and prompt templates are expanded. Pi `followUp()` (delivered only when agent would otherwise stop) exists, but the adapter NEVER calls `followUp`. So queue `followUp` only has content from extension-originated messages; ACP clients cannot enqueue follow-ups except by sending a later `session/prompt` after the turn ends. (docs/metadata.md :413-418 says this explicitly.)
- Modes: pi `steeringMode` / `followUpMode` ("all" | "one-at-a-time", default one-at-a-time per pi docs/settings.md:34-35) only change how a multi-message queue drains. Adapter exposes them ONLY as builtin slash commands `/steering [all|one-at-a-time]` and `/follow-up [...]` (builtin-commands.ts:192-202) - not as configOptions, not as ACP methods. There is no `set_steering_mode` RPC. `/queue` lists (`[steer] first line`) and `/queue clear` clears (works mid-turn).
- Reporting back: pi emits `queue_update` on enqueue AND when a queued user message starts (removal from queue happens at `message_start` of the user message, pi agent-session.js:790-800). Adapter maps every `queue_update` to `session_info_update _meta.pi {event:"queue", steering:string[], followUp:string[]}` (translate.ts:259-269) - full snapshots of pending texts (text only, images not shown). That is the only signal: there is NO `user_message_chunk` echo when the steered message is actually delivered (user message_start returns [] in translate.ts:176-182), no messageId for user messages, no ack beyond `{outcome:"injected"}`. A client sees delivery = steering list shrinking, then the assistant continuing. (INFERRED: if the client wants to display the injected message in the transcript it must do so itself; replay via `session/load` shows it as a normal `user_message_chunk` because it is persisted as a user message in the branch.)
- Cancellation: `session/cancel` (session.ts:718-732): sets `cancelled`, `session.clearQueue()` (drops steering+follow-up), aborts bash, compaction, retry, then `session.abort()`; clears open tool calls (the adapter itself does not fabricate failures, though observed live on 0.1.9 / pi 1.7.0 an aborted bash tool call does emit `tool_call_update` with `status:"failed"`). Pending `session/prompt` resolves `stopReason:"cancelled"` after flush (settle(): cancelled wins over error). A prompt aborted through pi is also mapped via `assistantStopReasonToAcp` (aborted->cancelled, length->max_tokens, else end_turn). No `refusal`/`max_turn_requests`. Cancelling an idle session is harmless.
- Errors for prompt: not accepted by pi -> -32602 (or -32000 auth_required if looks like auth); accepted but model error -> `session_info_update {event:"failure",kind}` then rejects with -32603 (or -32000 for auth) with `data.pi {assistantError, failure}`; delivery failure -> -32603. `auth_required` always attaches `data.authMethods` (agent.ts enrichAuthError).
- Idle behaviour for steering: prompt-required answer only; the client must send `session/prompt`.
INFERRED / unknowns:
- Race: prompt received when `inflight` exists but pi is not streaming (e.g. pi still in pre-flight/compaction): `steer` -> `agent.steer` queues for the next run; may sit until another turn. Not tested.
- Concurrent prompt with `/ext-command` text while running will throw from steer and reject that second prompt (plain Error -> SDK -32603).
- `_meta.steering` request meta is read nowhere; `supported:true` is advertisement only.

## 6. Permissions, content, auth, errors
- Permissions: Pi has no tool-approval step; adapter never calls `session/request_permission` for tool calls (confirmed by grep: only ui-context.ts:90). No allow/reject for edits or bash. Only protection: workspace-scope extension blocks tool_call outside cwd + additionalDirectories when `additionalDirectories` was supplied (workspace-scope.ts:270-273). Extension select/confirm fallback uses PermissionOptions with kind `allow_once` (select options `choice-N`; confirm `yes` allow_once / `no` reject_once), toolCall kind "other", id `pi-ui-<method>-<ts>`, rawInput `{method,...}`. `allow_always`/`reject_always` never offered. Cancelled outcome -> undefined/false to the extension.
- Prompt content (prompt.ts): text -> as-is; resource_link -> `[resource_link name="..." path="..."]`; resource with `text` -> `<context ref="path">...</context>` (file:// to path); image png/jpeg/webp/gif (+`image/jpg` normalised) -> pi ImageContent (rejected if model lacks image input, empty, other MIME); audio, binary resources, unknown block types -> -32602 `unsupported prompt content type`. Live (0.1.9 with Pi 1.7.0, 2026-12-11): a PDF `resource` with `blob` fails the whole prompt with `-32602 "Invalid params: unsupported prompt content type: resource (binary)"`, although `promptCapabilities.embeddedContext` is `true`. Empty text+no images -> -32602 "empty prompt".
- Terminal output: see section 1 (delegated terminal / display-terminal meta / fenced text).
- Auth: pi-owned credentials (`~/.pi/agent/auth.json`, models.json). No `-32000` at initialize; `-32000 auth_required` with `data.authMethods` on session/new, prompt. `/login`,`/logout` slash commands are refused. Session/new with no usable model fails (and removes the empty file); load/resume/fork tolerate missing model (log only).
- Errors map: `invalidParams` -32602 (unknown session, bad cwd/params, unknown config, model switch mid-turn), `internalError` -32603, `authRequired` -32000, methodNotFound for unknown ext.
- Misc: startup banner message on new session; session titles from pi names; `delegation` and cwd trust (`.pi/` project resources need `_pi/trust_project`, a stored decision, or `--trust-projects`) - untrusted projects emit a diagnostic warning in `_meta.pi.diagnostics`.

## 7. Live: sub-agents and hooks

Observed live on 2026-12-10 (`@openma/pi-acp` 0.1.9, Pi 1.9.0) with a plain ACP client in a scratch git repo.

Pi has no sub-agents or hooks of its own (Pi's README: it "skips features like sub-agents"). Both come from extensions. The probe used two project-local extensions in `.pi/extensions/`, loaded after `_pi/trust_project {remember:false}`:
- A hook extension: `pi.on("session_start")` logged, and `pi.on("tool_call")` returned `{block:true, reason}` when the tool input contained "blocked".
- A copy of Pi's example `examples/extensions/subagent`, with a project agent `reader` in `.pi/agents/reader.md`.

Hooks:
- `session_start` ran once, with `reason:"reload"`: trusting the project reloads the extensions after the session started.
- `tool_call` ran before every tool call. The blocked `write` arrives as `tool_call_update {status:"failed", rawOutput:{content:[{type:"text", text:"<reason>"}]}}`, with the reason in `content`. Pi sends no permission request; the model was told and carried on.

Sub-agents:
- The example spawns a separate `pi --mode json -p --no-session` process for each sub-agent. Unchanged, it fails under the adapter: it re-runs `process.argv[1]`, which is the adapter script, and that rejects `--mode` ("Subagent exited with code 2"). The probe patched it to always run `pi`.
- The parent sends one `tool_call` "subagent" with `_meta.pi.extension` set to the extension's path. Its `tool_call_update`s stream the sub-agent's progress as replacement text in `content` ("(running...)", then the report), and the completing update has the report in `rawOutput.content` and the full child transcript in `rawOutput.details.results[].messages`.
- None of the sub-agent's own tool calls, thoughts or message chunks reach the client: they stay inside the child process. The parent relays the report in its own text.
- The child `pi` process did not load the project's hook extension: `remember:false` trusts the project only in the adapter's process [I].

## Gaps / not verified
- Runtime behaviour, except sub-agents and hooks (section 7). Exact SDK 1.4 wire naming of `session/fork` (code uses `unstable_forkSession`) and of capabilities like `auth.logout` in the SDK schema not checked.
- Pi version actually installed by users can be anywhere in >=1.3.0 <2; steering code read against 1.7.0.
