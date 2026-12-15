# ACP capabilities: Antigravity CLI (`agy acp`)

What Google Antigravity CLI's ACP server supports, for BotDepot as an ACP client. Launch: `botdepot attach -- agy acp`.

- Read: `agy` 1.5.18 (macOS arm64). A Go binary (google3 build); the ACP server is hand-written Go in `google3/third_party/jetski/cli/acp/{acp,auth,jsonrpc,mcp,messages,router,schema,server,session,sessionconfig,stepview}`. `agy acp` first shipped in 1.5.0. The source is closed.
- Method, on 2026-11-29: live probes over stdio with model `gemini-3.8-flash` at thought level `low`, in an empty scratch directory with two files; plus a static read of symbols, string literals, and the changelog embedded in the binary. **Live** = observed on the wire, **[C]** = confirmed in binary or changelog, **[I]** = inferred.

## Summary for BotDepot

| Topic | Support |
|---|---|
| `session/load` | Live: replays user messages, agent messages, tool calls (final state with `rawOutput`), usage, and title. No thoughts or `tool_call_update` on replay. Restores conversation context but **not the model**: it returns the default model, so set it again after loading |
| `session/resume` | Live: no replay; returns the same shape as load |
| `session/close` | Live: `{}`; the session stays on disk, loadable, and listed |
| `session/list` | Live: all sessions (584 here); ignores `cwd`; no `nextCursor` |
| `session/fork` | 1.5.18: no (`-32601`). 1.5.29 Live: yes; advertised in `sessionCapabilities.fork`, returns `{sessionId, models, modes, configOptions, _meta}` |
| `session/delete` | No (`-32601`) |
| `/clear` | No. Sent as text it is an ordinary prompt; context is kept |
| `/compact` | Yes; ends the turn with only a `usage_update`, no message |
| Steering | Yes: a second `session/prompt` during a turn is injected into the running turn. No steering extension method |
| Usage | `usage_update {used, size}` after each model call; `PromptResponse.usage` with token counts. No account quota/credits over ACP (only `_meta.antigravity.tier` on `session/new`); out-of-band `agy -p "/usage" --output-format json` works |
| Plans | No `plan` updates. The model's step list arrives as an `update_steps` tool call instead (timelines) |
| Modes | `default`, `accept-edits`, `auto`, `plan` (`session/set_mode` works) |
| Permissions | `allow` (`allow_once`) and `deny` (`reject_once`) only |
| MCP | stdio only (no `mcpCapabilities`). Starts each stdio server and runs `initialize` and `tools/list` during `session/new`, before any prompt (live 1.5.30, 2026-12-15) |
| System prompt | `_meta.antigravity.systemPrompt.append` on `session/new` |
| Sub-agents | Live: only an `invoke_subagent` tool call, which completes at once. The sub-agent runs in the background and none of its text or tool calls reach the client; the parent relays its report. See [Sub-agents](#sub-agents) |
| Hooks | Live: agy runs user and workspace `hooks.json` hooks itself without a client opt-in; a `PreToolUse` deny arrives as a failed tool call. See [Hooks](#hooks) |

## Live findings

### initialize

The response is the same whether the client sends no capabilities or `fs`, `terminal`, `elicitation.form`, `session.cursors`, `session.compaction`, `plan`, and `_meta.terminal_output`:

```json
{"protocolVersion":1,
 "agentCapabilities":{"loadSession":true,"load_session":true,
   "promptCapabilities":{"image":true,"audio":false,"embeddedContext":true},
   "sessionCapabilities":{"resume":{},"close":{},"load":{},"list":{},"additionalDirectories":{}},
   "session_capabilities":{ "...same as sessionCapabilities..." },
   "auth":{"logout":{}},
   "_meta":{"antigravity":{"tier":true,"systemPrompt":{"append":true}}}},
 "agentInfo":{"name":"Antigravity ACP Server","version":"1.5.18"},
 "authMethods":[{"id":"oauth-personal"},{"id":"oauth-business"},{"id":"gemini-api-key"},{"id":"agent-platform"}]}
```

- Capability keys appear in both camelCase and snake_case (`load_session`, `session_capabilities`).
- No `mcpCapabilities` field, so only stdio MCP servers work.
- No top-level `_meta.steering`, although steering works (see below).
- 1.5.29 Live (2026-12-11, `pnpm acp-probe`): `sessionCapabilities` is `{resume, close, load, list, additionalDirectories, fork}`, each also repeated under a snake_case key (`session_capabilities`, `load_session`, `mcp_capabilities`). `promptCapabilities` adds `audio: true`. `_meta.antigravity` has `tier`, `systemPrompt.append`, `autoReview`. `agentInfo` `{name:"Antigravity ACP Server", version:"1.5.29"}`. `session/fork` after one prompt returned a new `sessionId` with the same models, modes, and config options.

### session/new

- Returns `{sessionId, models, modes, configOptions, _meta}`, then sends `available_commands_update` and `usage_update {used: 0, size: 1048576}`.
- `models.availableModels` lists one entry per model and effort (for example `gemini-3.8-flash-low`).
- `configOptions`:

| id | category | values |
|---|---|---|
| `model` | `model` | `gemini-4-neon` (default), `gemini-4-carbon`, `gemini-4-argon`, `gemini-4-hydrogen`, `gemini-pro-orchestrator-neon`, `gemini-pro-orchestrator`, `gemini-pro-orchestrator-argon`, `gemini-3.8-flash`, `claude-opus-5-5`, `claude-sonnet-5-5`, `gpt-oss-120b-medium` |
| `thought_level` | `thought_level` | `low`, `medium`, `high` (default), `xhigh` |
| `mode` | `mode` | `default`, `accept-edits`, `auto`, `plan` |

- `session/set_config_option` works and is followed by `config_option_update`. `session/set_mode` returns `{}`.
- Observed in BotDepot timelines (2026-12-04 to 2026-12-11): config values `model` `gemini-4-neon`, `gemini-4-carbon`, `claude-opus-5-5`, `claude-sonnet-5-5`; `thought_level` `medium`; `mode` `auto`. Usage records carry only context `used`/`size` (no cost). `size` is `1048576` on Gemini models and `1000000` after switching to `claude-opus-5-5` (session `ebe40ea4`).

### A turn with a tool call

Order of updates: `session_info_update` (title) → `agent_message_chunk` → `usage_update` → `tool_call` (`in_progress`) → permission request → `tool_call_update` (`pending`, then `in_progress`, then `completed` with `rawOutput`) → `agent_message_chunk` → `usage_update` → `session/prompt` result.

- Tool call fields: `toolCallId`, `name` (for example `run_command`), `args`, `status`, `kind` (`execute`), `title` (the command line), `rawInput` (`{CommandLine, WaitMsBeforeAsync, toolSummary}`), and `rawOutput` on completion. No `locations` for shell commands. In this 1.5.18 probe `rawOutput` was `{output}` with no `content`; 1.5.29 Live sends `rawOutput {output, exit_code}` and one text `content` item with the same text (`Command exited with code 0.\n\nCommand output:\n…`), as do BotDepot timelines from 2026-12-04 on (see [Tool calls in BotDepot timelines](#tool-calls-in-botdepot-timelines)).
- `session/request_permission` carries the full tool call and two options: `{optionId:"allow", kind:"allow_once"}` and `{optionId:"deny", kind:"reject_once"}`. No `allow_always`. Two requests arrived for the same `toolCallId` in each tool turn.
- `session/prompt` result: `{stopReason:"end_turn", usage:{inputTokens, outputTokens, cachedReadTokens, cachedWriteTokens, thoughtTokens, totalTokens}}`.

### Steering (second prompt during a turn)

Prompt A ("write 1 to 40") was sent, then prompt B ("also write banana") 2.5 s later while A was streaming:

- B was injected into the running turn: the stream continued `... 39 40` then `banana`, as one answer.
- When B supersedes A (`Lease.Superseded`), A's `session/prompt` can resolve early with `stopReason: "end_turn"` and no `usage`, while B's `session/prompt` stays open until the turn actually finishes (returning `stopReason: "end_turn"` and the turn's `usage`). The client must keep the turn active until all in-flight `session/prompt` requests settle.
- No update marks the injection, and the injected prompt is not echoed. On `session/load` it is replayed as its own `user_message_chunk`.
- `_session/steering` and `session/steer` return `-32601 Method not found`.
- BotDepot timelines (2026-12-04 to 2026-12-11) hold 17 steered prompts, all `delivered`, none with a steer note.
- [C] A prompt sent while a permission or question is waiting is refused: "the running prompt is waiting for a permission or question answer; answer it or send session/cancel, then send this prompt again".

### Tool calls in BotDepot timelines

Observed in 8 BotDepot session timelines from 2026-12-04 to 2026-12-11 (2017 tool calls). Timelines hold the merged final state of each call, so they show no update order. BotDepot drops `rawOutput` over 1 KiB when `content` carries the output, so a missing `rawOutput` below may be BotDepot's.

- `toolCallId` is `call_<digits>`. Kinds seen: `read`, `edit`, `execute`, `search`, `other`. Statuses seen: `completed`, `failed`, and `in_progress` for calls never finished.
- `read`: title `File <path>`, with the path relative to the session `cwd` (`../` for paths outside). `rawInput` is `{Path}`, `{Path, StartLine, EndLine}`, or `{Path, StartLine}`. One `locations` entry with the absolute `path` and no `line`. `content` is one text item starting `Showing lines <a>-<b> of <n>` followed by numbered lines (`Showing binary file of type image/png` for images); `rawOutput`, when kept, is the same string.
- `edit`: title `File <path>` as for `read`. `rawInput` is `{Path, Target, Replacement}`, `{Path, Edits}`, `{Path, Content, Overwrite}`, `{Path, Content}`, or `{Path, Content, Append}`. One `diff` item (`oldText` is `null` for a new file) and one path-only location. `rawOutput` is `{}`.
- `execute`: title is `rawInput.CommandLine` verbatim. `rawInput` is `{CommandLine, WaitMsBeforeAsync, toolSummary}`, plus `BypassSandbox: true` on some calls. `rawOutput` is `{exit_code, output}`, and `content` is one text item equal to `output` (`Command exited with code <n>.\n\nCommand output:\n...`). A non-zero exit code still ends `completed`. Long output is cut, with a note pointing to a file under `~/.gemini/antigravity-cli/brain/<id>/.system_generated/steps/<n>/output.txt`.
- `search`: title `"<query>" on Web`, `rawInput` `{query}` or `{query, domain}`, no `content`, `rawOutput`, or `locations`. BotDepot derives no `search` field for agy.
- `other`, titled `Run <tool>`:
  - `update_steps`: `rawInput {steps: [{title, status}]}` with statuses `pending`, `in_progress`, and `done`; no output. This is agy's step list (no ACP `plan` update).
  - `manage_task`: `rawInput {Action, TaskId}` with `Action` `status` or `kill` and `TaskId` `<conversation-id>/task-<n>`; no output except an error string on failure.
  - `invoke_subagent`: 3 more calls with the shape described in [Sub-agents](#sub-agents).
- MCP tools, two shapes:
  - 2026-12-04 to 2026-12-08: kind `other`, title `Run mcp_<server>_<tool>` (for example `Run mcp_botdepot_send_message`), `rawInput` is the tool arguments plus `toolSummary`.
  - From 2026-12-09 (session `7eb4b503`, 2 calls; 1.5.29 Live): kind `execute`, title `MCP Tool <tool>` (no server), `rawInput {ServerName, ToolName, Arguments}`. `Arguments` was a JSON string in the timeline and an object in the 1.5.29 probe. The permission request carries the same tool call (also with `name:"call_mcp_tool"` and `args`). Before the call, agy reads the tool schema from `~/.gemini/antigravity-cli/mcp/<server>/<tool>.json` with a `read` tool call.
  - In both, `rawOutput` is the result text and `content` one text item with the same text.
  - BotDepot auto-approves its own tools by `ServerName` and `ToolName` (`isAutoApprovedToolRequest`), since the `execute` kind alone looks like a shell command.
- A failed call (`read` of a missing file, `edit` whose `Target` does not match, MCP error) has `rawOutput` set to the error string and the same text in `content`.
- No call has `autoApproved`, including sessions in `auto` mode.

### Sub-agents

Observed live on 2026-12-10 (`agy` 1.5.27), prompted to start a sub-agent that reads a file:

- The parent sends one `tool_call` `invoke_subagent` (`kind:"other"`, title "Run invoke_subagent", `rawInput {Prompt, Role, TypeName:"research"}`), and its `tool_call_update` goes to `completed` at once, with no `rawOutput` or `content`.
- The sub-agent runs in the background. None of its text, thoughts or tool calls reach the client: every update is on the parent `sessionId`, and no other method arrives.
- When the sub-agent finishes, the parent continues within the same `session/prompt` and relays the report in its own `agent_message_chunk`s.

### Hooks

Observed live on 2026-12-10 (`agy` 1.5.27), with workspace hooks in `<cwd>/.agents/hooks.json` (`SessionStart`, and `PreToolUse` with matcher `*` printing `{"decision":"deny"}` when the tool arguments contain "blocked"). The `hooks.json` format and payloads are documented in the binary ("Lifecycle Hooks") [C].

- agy runs the hooks itself under `acp`. The client sends no opt-in, and no hook request reaches the client.
- `SessionStart` ran twice per ACP session, with the same `conversationId`.
- The denied call arrives as `tool_call_update {status:"failed", rawOutput:"tool call denied by pre-tool hook: <reason>"}`, with the same text in `content`. No permission request is sent for it.
- A `PreToolUse` hook that prints `{}` denies the call too, with an empty reason. Hooks must print `{"decision":"allow"}` to let a call through.
- `allow` does not skip the client's permission request. For an allowed call that asks permission, `PreToolUse` ran twice, around `session/request_permission`.
- Every payload carries `lastUserInput`, so a hook that matches on the whole payload also matches words in the user's prompt.

### Cancel

`session/cancel` 2 s into a turn: the prompt resolved with `{stopReason: "cancelled"}` (no `usage`) within a few milliseconds, and no `session/update` followed it.

### Slash commands as text

- `/clear` is not a command. The model answered it as a prompt (it finished the cancelled request), and the next prompt showed the context was kept.
- `/compact` ran without any message: the turn ended with `end_turn`, one `usage_update`, and the result's `usage`.

### session/load, resume, list, close

- `session/load` in a new process returns `{sessionId, models, modes, configOptions, _meta}`. The replay contained 7 `user_message_chunk`, 7 `agent_message_chunk`, 2 `tool_call` (final state, `completed`, with `rawOutput`), 1 `usage_update`, 1 `session_info_update`, and `available_commands_update`. No `agent_thought_chunk`, no `tool_call_update`, no `messageId`, no replay marker in `_meta`.
- The model is **not** restored: load reported `gemini-4-neon` though the session ran on `gemini-3.8-flash`. The mode was `default`.
- Loading the same session again in the same process succeeds.
- `session/resume` returns the same shape with no replay, then `available_commands_update` and `session_info_update`.
- Unknown session id: `-32002 Session not found: <id>`.
- `session/list` returns `{sessions:[{sessionId, cwd, title, updatedAt}]}` for all 584 sessions with no `nextCursor`, with or without `cwd`.
- `session/close` returns `{}`. Afterwards session requests fail with `-32602 Session not found` until the session is loaded again; it stays in `session/list`.
- Unknown method: `-32601 Method not found: <method>`.

## Static findings (binary and changelog)

### Binary
Go (go1.28 internal RC, google3 build), Mach-O arm64. No embedded JS/protobuf descriptor for ACP; ACP is hand-written Go in
`google3/third_party/jetski/cli/acp/{acp,auth,jsonrpc,mcp,messages,router,schema,server,session,sessionconfig,stepview}`.
Go inlines short constant-string compares, so method names ("session/new" etc.) are NOT in rodata; they are inferred from handler symbols.
Embedded changelog (strings.txt lines ~181600-182800) is the best doc source.

### Handlers (symbols `server.(*Server).handle*`) - confirmed by symbol
handleInitialize, handleAuthenticate, handleLogout, handleSessionNew, handleSessionLoad (also serves resume), handleSessionList,
handleSessionClose, handleSessionPrompt, handleSessionCancel, handleCancelRequest ($/cancel_request), handleSessionSetMode,
handleSessionSetModel, handleSessionSetConfigOption. No fork/delete/steer handler symbols. `Method not found: %s` / "JSON-RPC method not found" literals exist.
Agent->client: `session/update`, `session/request_permission` (literal "session/request_permission RPC failed"), `elicitation/create`
(literal "elicitation/create for session %s (%s) step %d ended without an answer"). Types: schema.CreateElicitationParams/Result, ElicitationSchema,
ElicitationProperty, ElicitationEnumOption, ElicitationMultiSelectItems, ClientElicitationCapabilities.SupportsForm.
Router (`acp.runRouter`, `router.Router`) fronts worker processes (`--worker`); `Starting ACP server (pid %d, worker=%v, isJetski=%v)`, "Running ACP RPC loop...".
Telemetry names: acp_client_connected, acp_authenticated.

### Schema (types in schema pkg)
InitializeParams (ParsedClientInfo, Capabilities, SupportsElicitationForm), ClientInfo (HostPath, SurfaceSegments), ClientCapabilities, ClientAuthCapabilities
(SupportsTerminal; gateway auth caps), InitializeResult/AgentCapabilities(+AgentCapabilitiesMeta, AntigravityCapabilitiesMeta, AntigravitySystemPromptCap),
PromptCapabilities (json `promptCapabilities`, `embeddedContext`; image supported per changelog), MCPCapabilities, SessionCapabilities with
SessionResumeCapabilities, SessionCloseCapabilities, SessionLoadCapabilities, SessionListCapabilities, SessionAdditionalDirectoriesCapabilities,
AuthMethod, AgentAuthCapabilities, NewSessionParams (AdditionalDirs, DisableBuiltInTools, MCPServerList), NewSessionResult, SessionMeta (AdditionalRootList),
SessionModeState/SessionMode, SessionModelState/ModelInfo, ConfigOption/ConfigOptionValue, ListSessionsResult/SessionInfo, PermissionOption, AllowedOutcome,
RequestPermissionParams/Result, SessionNotification, AuthenticateParams/Result.
Server tolerates both camelCase and snake_case on input: struct fields `additionalDirectories`+`additionalRoots` (NewSession/_meta), `disableBuiltInTools`,
`mcp_capabilities`, `client_capabilities`, `session_capabilities`, `session_id`, `previousAuthMethod`, `loadSession`/`load_session`, `authMethods`, `models`.
_meta keys: `_meta.antigravity.systemPrompt` = object with required `append` (literals: "Ignoring invalid systemPrompt in _meta.antigravity: missing 'append' key",
"Ignoring unsupported systemPrompt format in _meta.antigravity (expected object, got %T)"); `_meta.gateway` object ("`_meta.gateway` must be an object"; auth gateway/API key
via in-band `_meta`, ExtractInBandGeminiAPIKey). `extractAntigravitySystemPrompt`, `sessionSystemPromptAppend` functions.

### Session updates (messages pkg; literals in rodata) - confirmed
agent_message_chunk, agent_thought_chunk, user_message_chunk, tool_call, tool_call_update, current_mode_update, session_info_update, config_option_update,
available_commands_update, usage_update. NO plan update type found (no PlanSessionUpdate symbol). Tool content types: ContentToolCallContent, DiffToolCallContent
(oldText/newText, trailing newline trimmed 1.5.9). ToolCallLocation exists; rawInput/rawOutput json tags exist. Content blocks: text, image, resource_link, embedded resource.
Usage: `messages.Usage`, `session.usageFromModelUsageStats`, `sendStateUsageUpdate`, ContextWindow; usage_update sent at session start/load, after each model call, after model/thinking change (changelog 1.5.8);
turn-final usage combines background work.
Prompt handling: leading slash commands/skills still recognised after attached resources (1.5.15). `prompt[%d]: image: %w`, "unsupported mimeType %q".
Editor-supplied unsaved content for embedded resources is used instead of disk (1.5.13; `editorContentsLabel`, `isWholeFileURI`, `resourceLinkText`).

### Modes / models (sessionconfig pkg)
Modes (ModeID/ParseModeID/OffersMode): `default` (standard), `accept-edits` (auto-approve edits, prompt for commands), `plan` (research/plan, no changes),
`auto` (1.5.4; offered only where CLI offers Auto mode; approves workspace edits, sandboxed commands). Config options: model option (ModelOptions/ModelOptionID, per-family
effort variants: efforts/variantForEffort) and thought level (`thought_level` literal; errors "%s has no %q effort (available: %s)", thoughtLevelNotOfferedError),
mode config option (ModeConfigOption). Each session keeps own model + thinking level. All account models offered to all clients (1.5.1). Model IDs seen in strings:
gemini-3.1-pro-preview, gemini-3-flash-preview, gemini-4-hydrogen-high, gemini-4-carbon-medium, claude-opus-5-5-medium, claude-sonnet-5-5-high (display "Gemini 3.8 Flash (Low)", etc).
Cheapest candidate to pick when probing: a "Flash (Low)" entry (e.g. Gemini 3.5 Flash (Low)); confirm from live configOptions.

### Lifecycle - confirmed via changelog
- load: replays history and replies only after replay finishes (1.5.15; previously cut off after 2 s); re-attaches to running session incl. pending permission/question prompts. Unknown id -> JSON-RPC -32002 (previously -32603). `replayHistory` func, `SkipHistory`/`IsSkippedHistory` state (resume = skip history).
- resume: restores without replaying history (1.5.0). Closing/reloading/resuming while prompt runs ends that prompt as `cancelled` (1.5.1).
- close: cancels prompt, stops subagents/background tasks even when idle (1.5.10); conversation remains on disk.
- cancel: in-progress tool calls closed on cancel (1.5.15); cancelling does not stop the next prompt (1.5.1); no session/update after the prompt reply (1.5.1).
- list: backed by ListConversations over local store (race with startup listing fixed 1.5.10); live shows it ignores cwd (583 sessions). Paging: ListSessionsResult has `nextCursor` tag (inferred cursor paging).
- Persistence: `~/.gemini/antigravity-cli/conversations` (SQLite trajectory DB, WAL; tables trajectory_meta, steps, gen metadata); all conversations kept (1.5.17-ish: no 500 pruning). Auth state: `acp-auth-state.json`. App data dir env ANTIGRAVITY_APP_DATA_DIR. Settings: `~/.gemini/config/config.json`, settings.json. Advisory banner when same conversation open in other CLI instance (no hard lock; concurrent-writer warning only).
- Capacity: `checkSessionCapacity` / `maxConcurrentSessions` tag exist (limit not recovered).
- fork: in 1.5.18 no ACP handler (methodNotFound -32601); 1.5.29 handles `session/fork` (see summary). delete: no handler.

### Steering / mid-turn - confirmed by changelog + symbols
Changelog 1.5.0: "steering a running turn by sending another prompt". Symbols: session.Lease.Steer, State.WaitForSteer, State.FinishSteer, session.SteerResult, AcquireTurn/YieldTurn/HoldOwnedTurn, MarkOwnInput/IsOwnInput.
So a second `session/prompt` while a turn runs is injected into the running turn (no queue, no `_meta`/extension method); the second request returns via SteerResult
(its own response, behaviour of stopReason not verified; inferred: the superseded/steered prompt resolves while the first continues, `Lease.Superseded`).
Exception literal: "the running prompt is waiting for a permission or question answer; answer it or send session/cancel, then send this prompt again" => steering is REFUSED (error) while a permission request or question is outstanding.
No `_session/steering`, `session/steer`, `session/inject` literals found. TUI has separate `queuedMessages` setting (queue vs send-immediately) not applicable to ACP.

### Permissions / questions - confirmed
Server.requestPermissionFromClient -> session/request_permission with PermissionOption (kinds incl. allow_once literal; allow_always/reject_* inferred), outcome AllowedOutcome.
Second approval for same tool call produces a fresh request (1.5.4). Subagent permission requests/questions forwarded to editor (1.5.16). AskQuestion: `askQuestionWithForm` -> `elicitation/create`
(form mode, only if client advertises elicitation form: `SupportsElicitationForm`), else `askQuestionInChat` / `FallbackQuestionFormToChat` (question text sent as message chunk, answer by next prompt). `buildQuestionElicitation`, `questionAnswersFromElicitation`.
Permission resolution: resolveToolPermission, autoApprovesWrite, settingsProvider grants/EffectivePermissionMode/sandbox. Tool call ids: stepTarget.wireToolCallID; kinds/locations via stepview.KindTitleAndLocations; diffs via stepview.DiffContent / genericEditDiff.
clientCapabilities effects: terminal -> ClientAuthCapabilities.SupportsTerminal (auth method `terminal-login` shown only to terminal-capable clients); elicitation.form -> elicitation/create. No evidence of fs/readTextFile client calls (agent uses own FS) or session.cursors/plan; `callClient` generic exists.

### Subagents
Child streams: session.childStream, WatchChild, sendChildStepUpdatesForGen, watchKnownSubagents, CancelSubagent. Child steps are surfaced as tool calls/updates under the parent session (not seen live: see [Sub-agents](#sub-agents) under Live findings); turn stays open until non-daemon background tasks/subagents finish (1.5.15). /swarm preview (message board) and /teamwork exist as slash commands (changelog 1.5.5: swarms).

### Auth
Methods (literals): `oauth-business`, `gemini-api-key` (GOOGLE_API_KEY/GEMINI_API_KEY; "Gemini API key"), `agent-platform` (Vertex), `terminal-login`, gateway ("AI API Gateway", `_meta.gateway`), consumer OAuth. `agy acp --login` for headless Google sign-in. Errors: "Authentication required", "Unsupported authentication method %q; this agent supports %q". Logout handler exists. Failed turns report specific error (1.5.9).

### Slash commands
Commands come from language server GetSlashCommands (agent's customization incl. custom agent, 1.5.2). Leading `/cmd` in prompt text executed as in TUI (/plan, /compact work in ACP, 1.5.15). `/compact` (TUI 1.x): summarizes conversation, ends turn; `/compact <msg>` summarizes then answers msg; keeps attachments in summary. In print mode interactive-only commands like /clear are refused ("-p /clear"); ACP behaviour of /clear//new not found (inferred: not supported/passed as text). Compaction progress reporting over ACP not found.

### Account quota and credits (verified 2026-11-30)

- **Not exposed over ACP.** `cli/acp/server.(*Server)` has no quota/credits RPC handler, no quota `_meta` on `usage_update` or `PromptResponse`, and no local interception of `/usage`, `/quota`, or `/credits` (none of them appear in `available_commands_update`). Only the subscription tier is returned in `session/new` `_meta.antigravity.tier` (`{name, id, upgradeUri}`).
- **How `agy` implements `/usage` and `/credits`:** CLI-local slash commands in TUI (`cli/commands.(*usageCommand)`) and print mode (`cli/printmode.runCommand` → `usageReport` / `creditsReport`). Both call `backend.(*ServerBackend).RetrieveUserQuotaSummary` (local language server RPC `/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary` → Google backend `RetrieveUserQuotaSummary` / `FetchQuotaStatus`) and `GetG1Credits`. `serverTurns` in `cli/acp/server` inherits those methods from `ServerBackend`, but never wires them into ACP.
- **Live print-mode probe:** `agy -p "/usage" --output-format json` and `agy -p "/credits" --output-format json` run read-only without creating a conversation (`conversation_id: ""`, `num_turns: 0`, `total_tokens: 0`):
  - `/usage` returns `command: {name: "usage", data: {description, groups: [{name, description, buckets: [{id, name, description, window: "weekly"|"5h", remaining_fraction, reset_time}]}]}}`.
  - `/credits` returns `command: {name: "credits", data: {remaining_credits, upgrade_uri}}`.
  - Caveat: each invocation takes ~14–16 s because it boots a fresh embedded language server process.

### Public docs
Not fetched (no WebSearch run before the permission stop). Embedded changelog is the only doc source: 1.5.0 introduced `agy acp`.

