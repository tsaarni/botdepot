# ACP capabilities: Kiro CLI (`kiro-cli acp`, V3 engine)

What Kiro CLI's ACP server supports, for BotDepot as an ACP client. Launch: `botdepot attach -- kiro-cli acp --agent-engine v3`.

- Read: Kiro CLI 3.7.1 (build `84f7ef46`, 2026-11-28), macOS universal zip from `https://prod.download.cli.kiro.dev/stable/3.7.1/`. The source is closed.
- Architecture: the Rust `kiro-cli` binary embeds the V3 engine "KAS" (`@kiro/agent` 0.66.145, a Node/Bun bundle). On first V3 start the CLI unpacks it to a runtime dir (`KIRO_RUNTIME_DIR`), then relays ACP stdio to `node_modules/@kiro/agent/dist/server/acp-server.js` (`crates/chat-cli/src/cli/kas_acp_relay`).
- Method: static reading of the minified bundle (18 MB, no source maps; offsets below are byte offsets into `acp-server.js`) and strings in the Rust binary, plus the Kiro docs (kiro.dev/docs/cli/acp/, kiro.dev/docs/cli/v3/acp-migration/, kiro.dev/docs/cli/agent-harness/, updated 2026-11-24). On 2026-11-29. **[C]** = confirmed in code, **[I]** = inferred.
- Observed live (logged out only): the Rust relay answers `initialize` itself before login with `loadSession:false`, empty `sessionCapabilities`, `agentInfo {name:"Kiro CLI Agent", version:"3.7.1"}`, and one auth method `kiro-login` ("Run 'kiro-cli login' in a terminal, then reconnect"). Every other method, including unknown ones, returns `-32000 Authentication required` until `kiro-cli login` or `KIRO_API_KEY`. So read capabilities from the `initialize` sent after login; the pre-login answer is a stub.
- BotDepot timelines: 21 Kiro sessions (`kiro-cli acp --agent-engine v3`, Linux, 2026-12-02 to 2026-12-11; Kiro's own logs on 2026-12-11 show 3.10.2). They hold what BotDepot persisted after normalizing ACP, not raw traffic. **[T]** = observed there (§9).

## Engines

- `kiro-cli acp` starts V3 by default from 3.0.0. It starts v2 when a v2-only flag is given (`--agent`, `--model`, `--effort`, `--trust-all-tools`, `--trust-tools`), for ACP clients Kiro knows need v2, or on systems that cannot run V3. `--agent-engine v2|v3` or the `acp.agentEngine` setting forces one. Both negotiate ACP `protocolVersion: 1`, so the version does not identify the engine.
- **v2 (legacy, Rust, `chat-cli-v2`)** uses its own `_kiro.dev/*` catalogue instead of standard ACP slash commands: commands are announced with the `_kiro.dev/commands/available` notification, run with `_kiro.dev/commands/execute`, and completed with `_kiro.dev/commands/options`; it has ACP handlers for `clear`, `compact`, and `rewind` with `_kiro.dev/clear/status` and `_kiro.dev/compaction/status` notifications, `_kiro.dev/session/{list,terminate}`, and `_kiro.dev/settings/{list,set}`. BotDepot should not target v2.
- **V3 (KAS)** is described below. `--auth-method client` makes V3 ask the ACP client for tokens with `_kiro/auth/getAccessToken` instead of using the CLI's login.

## Summary for BotDepot

| Topic | V3 support |
|---|---|
| `session/load` | Full replay with `_meta.kiro.replay:true` and per-item `messageId`/`timestamp`; `replayLimit` windows it, `_kiro/session/history` pages back; `noReplay` skips it. Unknown id silently creates an empty session unless `_meta.kiro.requireExisting`. |
| `session/list`, `session/close`, `session/delete` | Yes (`session/list` has no pagination) |
| `session/resume` | No |
| `session/fork` | Yes, fork point by `_meta.kiro.messageId`; no `cursor_update`. The fork is not loaded; call `session/load` |
| `/clear`, `/compact`, `/rewind` | Not slash commands in V3. Clear = `session/new`; compact = `_kiro/session/compact`; rewind = `session/fork` + `session/load` |
| Client instructions | `_meta.kiro.steering` documents on `session/new` and `session/load`, not stored with the session (§3) |
| `available_commands_update` | Prompts, skills, custom agents, workflows, `goal`; sent as `session/prompt` text |
| Steering | Yes: `_session/steer`, or a second text-only `session/prompt` during a turn. Reported with `session_info_update` `_meta.kiro.kind` `steering_queued` / `steering_injected` / `steering_cleared` |
| Usage | No `usage_update`; `session_info_update` kinds `context_usage` (percent) and `session_usage` (credits). Account limits: `_kiro/account/getUsage` (pull only), which BotDepot reads for the usage popover |
| Plans | No `plan` updates |
| Modes | `vibe` (built-in default), `spec`, `quick-spec`, `bug-fix`, `plan`, `autonomous`, `default-v2`, custom agents; a new session starts in the user's `chat.defaultAgent` (§9) |
| Permissions | `allow_once`, `allow_always`, `reject_once`, `reject_always`, plus `_meta.kiro.consent` scopes (session, workspace, user); Approve for me with the `approveForMeOption` opt-in and `KIRO_TRUST_CLASSIFIER_MODE=enforce`; `autopilot` only skips the file-change review (§9) |
| MCP | Client stdio, http, sse servers; `_kiro/mcp/status` notifications; a custom agent's `tools` list hides client servers it does not name (§9) |

## 0. Corrections to the migration doc

| Doc claim | Code |
|---|---|
| `_kiro/*` methods are listed in `agentCapabilities._meta.kiro.extensionMethods` | [C] Yes. The list is partial: handled methods such as `_kiro/mcp/*`, `_kiro/hooks/*`, `_kiro/checkpoint/*`, `_session/steer` and `_kiro/session/list` are not in it. |
| `_kiro.dev/commands/execute\|options` removed | [C] The string `_kiro.dev/` does not occur in the bundle. |
| `/clear` = session/new, `/compact` = `_kiro/session/compact`, `/rewind` = session/fork | [C] KAS has no built-in `/clear`, `/compact` or `/rewind` slash commands. These are client-side mappings in the Rust CLI. KAS provides `_kiro/session/compact` and `session/fork` (with `_meta.kiro.messageId`). |
| Replay is marked with `_meta.kiro.replay` | [C] `markReplayUpdate` (`MTe`, @15220909): `{...u,_meta:{...,kiro:{...,replay:true}}}`. Advertised as `_meta.kiro.replayMarking:true`. |
| `noReplay` on session/load | [C] `_meta.kiro.noReplay` skips the history replay, the safety bootstrap and settling replayed prompts. |

---

## 1. initialize

`KiroAgent.initialize` @17716490. The response is built @~17722700:

```js
return{protocolVersion:e.protocolVersion,              // echoes the client's version; no negotiation
 agentCapabilities:{loadSession:!0,
  promptCapabilities:{image:!0,embeddedContext:!0},   // audio not advertised
  mcpCapabilities:{http:!0,sse:!0},
  sessionCapabilities:{list:{},close:{},delete:{},fork:{_meta:{kiro:{messageId:!0}}}},  // no resume
  _meta:{kiro:{checkpoints:!0,sessionList:!0,policyNotifications:!0,strictSessionLoad:!0,
   autoMoveToBackground:!0,codeReview:u,extensionMethods:[...],
   sessionSources: remote? ["local","remote"]:["local"],
   sessionListScopes: remote? ["workspace","user"]:["workspace"],
   executionTargets: relay? ["local","cloud-sandbox"]:["local"],
   sourceProviders:bool, sharedModelPicker:!0, replayMarking:!0,
   autoCompactionThreshold:{min:0,max:80,default:80},          // WSi @465833
   mcpOAuthClientSecret?:true (if client secretStorage),
   modelFallbackReporting:!0,
   diagramRenderFormats?:[...] (if client diagrams),
   codeIndexAnalysisScopes?:["structural-only"(, "structural-and-analysis")] (flag c2s),
   logging?:{channels:[...],logDir} }}},
 authMethods:[{id:"aws-builder-id",name:"AWS Builder ID"},{id:"aws-iam-identity-center",name:"AWS IAM Identity Center"}]}
```
[C] There is no `agentInfo` field.

### extensionMethods, every entry [C]
Always present:
- `_kiro/knowledge`
- memory: `_kiro/memory/{list,get,create,update,delete,import,export,getImportPrompt,getSyncStatus,sync}` (`qCr` @7981101)
- `_kiro/codeIntelligence`
- `_kiro/environment/start_ssh_session`, `_kiro/environment/get_network_configuration`
- session: `_kiro/session/{context,compact,recap,export,history,recordRelationship,delete,rename}`
- jobs: `_kiro/job/{cancel,output,moveToBackground}`
- `_kiro/config/template`
- permission presets: `_kiro/permissions/presets/{list,stores,add,remove}`
- configuration: `_kiro/configuration/getState`, `_kiro/configuration/set`
- gateway keys: `_kiro/gateway/setKey`, `_kiro/gateway/removeKey`
- workflows: `_kiro/workflow/{new,invoke,load,inspect,list,pause,cancel,delete,listRecipes,listWatchHandlers,resumeAll,retry,update,resume}` (`s5r` @15330612)

Conditional:
- when code review is enabled: `_kiro/codeReview/list`, `_kiro/codeReview/get`
- when providers are configured: `_kiro/sourceProviders/list`, `_kiro/sourceProviders/listResources`
- with a persistent sandbox source: `_kiro/environment/{create,resume,stop,delete,update}_sandbox`
- when the client advertises `diagrams`: `_kiro/diagram/render`
- when the client advertises `secretStorage`: `_kiro/mcp/oauth/setClientSecret`, `_kiro/mcp/oauth/clearClientSecret`
- with flag `c2s`: `_kiro/codeIntelligence/startBuild`, `_kiro/codeIntelligence/cancelBuild`

### clientCapabilities read
`resolveCapabilities` (`mUr` @9481371):
- `fs.readTextFile` and `fs.writeTextFile`: file reads and writes go through ACP `fs/*`. Otherwise KAS uses Node fs.
- `fs._meta.kiro.{readFile,writeFile,stat,readDirectory,delete}`: KAS uses `_kiro/fs/{read_file,write_file,stat,read_directory,delete}` ext requests. These take precedence over plain `fs/*` (@15522605).
- `terminal`: commands run through client `terminal/*` only when there is no sandbox and the session does not run jobs (`selectCommandHost` @~15522057: `t.terminal&&!e&&!n?"client":"agent"`). Tool content then includes `{type:"terminal",terminalId}`.
- `_meta.kiro.*` boolean flags:
  - `secretStorage`: `_kiro/secret/{get,store,delete}`
  - `openExternalUrl`: KAS calls `_kiro/openExternalUrl {url}` (used for MCP OAuth)
  - `knowledge`, `infrastructureSafety`, `c2sViews`
  - `textSearch` and `findFiles`: `_kiro/search/{text_search,find_files}`
  - `streamingShellContent`: `_kiro/tools/content_chunk` notifications
  - `diagrams`, `approveForMeOption` (adds the `approveForMe` config option), `subagentSessions`, `sharedModelPicker`
  - `mcpApps:{mimeTypes:[...]}`
- Other `clientCapabilities._meta.kiro` keys read in initialize: `telemetryEnabled`, `telemetry.machineId`, `settings` (startup settings, `terminal.commandTimeoutMs`, `contentCollection`, `infraSafetyMonitor`, `goal`), `specLinks`, `specPhaseCheckpoints`, `requirementsAnalysis`, `userInput` (enables the `_kiro/userInput` request), `helpDocs[]`, `hooks.{enabled,v2}` (`_kiro/hooks/*` callbacks), `mcpElicitation`, and relay host fields.
- [C] There is no standard ACP `elicitation` capability use. Elicitation goes through `_kiro/mcp/elicitation`.
- [C] Multiplexed clients share the first `initialize` result (`SharedInitialization` @16841500). Later clients' differing `_meta.kiro` keys are ignored and logged.

---

## 2. Methods

### Client→agent standard methods [C]
These are wired through the bundled SDK router @304700. KAS implements:

`initialize`, `authenticate`, `session/new`, `session/load`, `session/list`, `session/delete`, `session/fork` (`unstable_forkSession`), `session/close`, `session/set_mode`, `session/set_config_option`, `session/prompt`, `session/cancel` (notification).

Not implemented: `session/resume`, `session/set_model` (the bundled SDK has no set_model route at all), `logout`, `providers/*`, `nes/*`, `document/*`.

Live (3.11.0, 2026-12-16, `pnpm acp-probe`; see [acp-methods.md](acp-methods.md)):

- Any method without a route, standard or made up (`session/set_title`, `session/status`, `quota/status`, `bogus/method`), fails with `-32603 Internal error`, `data.details: "[PersistenceClassification] Ext method \"<method>\" has no persistence classification. …"`, not `-32601`. `providers/list` and `session/resume` do return `-32601`. A client cannot tell a missing method from a failure by the code; it should use `initialize` capabilities.
- `session/set_mode {modeId:"__probe__"}` returns `{}` and `session/set_config_option {configId:"__probe__"}` returns the full `configOptions`: unknown ids are not refused.
- `initialize` advertises `sessionCapabilities {list, close, delete, fork}` and no `auth.logout`; auth methods `aws-builder-id`, `aws-iam-identity-center`.
- `_kiro/account/getUsage {sessionId}` (no model use) -> `{success, message: "Plan: KIRO CREDIT POOLING | 1 usage breakdowns", data: {planName, billingCycleReset: "2027-01-01", overagesEnabled, isEnterprise, usageBreakdowns: [{resourceType: "CREDIT", displayName: "Credits", used: 1918.51, limit: 50000, percentage: 3, currentOverages, overageRate, overageCharges, currency: "USD", hasLimit: true}], bonusCredits: [], addOnCredits: [], overageCapable}}`. `percentage` is a whole percent, rounded down (1918.51 of 50000 is 3.84%). Handled though missing from `extensionMethods`.

- `authenticate` (@17752716): `{methodId}`. Obtains a token from the auth provider and validates `_meta.kiro` on kiro-web. Returns `{}`.
- `session/delete` returns `{}`.
- `session/close` (@17749738): stops subagents, cancels the turn, disposes the session. Returns `{}`.
- `session/set_mode` (@17769804): switches the mode, persists it, broadcasts `config_option_update`, refreshes slash commands. Returns `{}`.

### Client→agent extension methods (`extMethod` @17732707) [C]
- `_kiro/session/list`: alias of session/list.
- Everything in the `capabilityHandlers` map (@~17723600):
  - session: `_kiro/session/{delete,rename,context,compact,recap,export,history,recordRelationship}`
  - checkpoints: `_kiro/checkpoint/revert`, `_kiro/checkpoint/revertMultiple`
  - MCP: `_kiro/mcp/{resetServer,getPrompt,getResource}`, `_kiro/mcp/oauth/{setClientSecret,clearClientSecret}`, `_kiro/mcp/identityProvider/{signIn,signOut}`
  - hooks: `_kiro/hooks/{triggerHook,setEnabled,list}`
  - `_kiro/powers/list`
  - specs: `_kiro/spec/{invoke,resolveSession,getTaskStatuses}`
  - permissions and policy: `_kiro/permissions/{explain,list}`, `_kiro/policy/check`, `_kiro/permissions/presets/*`
  - `_kiro/account/getUsage`
  - `_kiro/codeIntelligence(*)`, `_kiro/environment/*`
  - jobs: `_kiro/job/*`
  - `_kiro/codeReview/*`, `_kiro/memory/*`, `_kiro/diagram/render`, `_kiro/workflow/*`, `_kiro/sourceProviders/*`
  - config: `_kiro/config/template`, `_kiro/configuration/{getState,set}`
  - gateway keys: `_kiro/gateway/{setKey,removeKey}`
- Handled outside the map:
  - steering: `_session/steer`, `_session/steer/clear`
  - `_kiro/configuration/contribute`, `_kiro/knowledge`, `_kiro/safety/getProperties`
  - `_kiro/sandbox/applyConfig {configId,value}`
- Unknown methods throw `Error("Unknown ext method: …")`. Live 3.11.0: the client sees `-32603` (see above).

Brief shapes:
- `_kiro/session/rename {sessionId,title,sessionSource?}` → `{success}`
- `_kiro/session/delete {sessionId,sessionSource?:"local"|"remote"}` → `{success}`
- `_kiro/session/compact {sessionId,value?:string≤4000}` → `{success}`. The value holds extra instructions. Live (3.11.0, 2026-12-17): with `value: "Keep only the codeword; drop everything about the build tool."` the summary in `summarization_completed` kept the codeword and left out the build tool; without `value` it also succeeds. Returns `{success:false}` when a turn, subagent, prompt persistence or compaction is in progress. Emits `summarization_*` session_info updates.
- `_kiro/session/context {sessionId,subcommand:"show"|"add"|"remove"|"clear",path?,force?}` → `{success,message?,entries?,entry?,removed?,breakdown?}`
- `_kiro/session/recap {sessionId}` → `{text?}`. Returns `{}` when the session is busy. Live (3.11.0, 2026-12-17): `{}` also before the first turn; after one turn it answered in about 0.8 s with `{text: "We haven't started work on anything yet. …"}`.
- Live `_kiro/session/context {subcommand:"show"}` (3.11.0, 2026-12-17): `{success: true, entries: [], breakdown: {contextFiles: {tokens, percent, items: [{name: "~/.kiro/…", uri, tokens, matched, percent, progressivelyLoaded}]}, tools: {tokens, percent, mcp: {tokens, percent}, builtin: {tokens, percent}}, memory, kiroResponses, yourPrompts, sessionFiles}` (each `{tokens, percent}`; `percent` is in percent, 0.4 for 0.4%). Skills show as `progressivelyLoaded` files with 0 tokens. BotDepot runs `recap` and `context show` as its `/recap` and `/context` commands.
- `_kiro/session/export {sessionId,inline?}` → zip (session.json + messages.jsonl) as `{success,archiveBase64}` or a written path
- `_kiro/session/history {sessionId,beforeMessageId?,limit?}` → `{updates:SessionUpdate[],hasMore,oldestLoadedMessageId?}`. This pages older history after a windowed load.
- `_kiro/job/cancel {sessionId, jobId | all:true}` → `{jobs:[{jobId,wasRunning,confirmed}]}`
- `_kiro/job/output {sessionId,jobId,lines?}` → `{status,lines,…}`
- `_kiro/job/moveToBackground {sessionId,toolCallId}` → `{outcome,jobId?}`
- `_kiro/configuration/getState {observer:"connection"|"session"(+sessionId)|"workspace"(+roots)}`

### Client→agent notifications (`extNotification` @17854386) [C]
- `_kiro/powers/refresh`
- `_kiro/policy/ignore_files_changed {files[]}`
- `_kiro/terminal/settings_changed`
- `_kiro/contentCollection/settings_changed`
- `_kiro/mcp/toggle {enabled}`
- `session/cancel`

### Agent→client requests [C]
- Standard: `session/request_permission`, `fs/read_text_file`, `fs/write_text_file`, `terminal/{create,output,wait_for_exit,kill,release}` (gated by capabilities).
- Extension requests, via `sendClientExtMethod` (`gg`):
  - `_kiro/auth/getAccessToken {}` → `{accessToken,expiresAt,profileArn?,authMethod?,provider?}`. Used in `--auth=acp-callback` mode. KAS refreshes 3 minutes before expiry and rejects tokens that are already near expiry.
  - `_kiro/openExternalUrl {url}`
  - `_kiro/mcp/elicitation {sessionId,toolCallId,elicitation}` → `{action:"accept"|"decline"|"cancel",content?}`. A failure is treated as cancel.
  - `_kiro/userInput {sessionId,toolCallId,question,options}` → `{action,answer}`. Requires client `userInput`. Without it, KAS falls back to `session/request_permission` with allow_once options.
    - Live (3.11.1, 2026-12-17, `user_input` is a tool of the `spec` mode only; `vibe` and `plan` lack it): with `clientCapabilities._meta.kiro.userInput: true`, the request is `{sessionId, toolCallId, question: "**Which color do you prefer?**" (Markdown), options: [{title: "red"}, {title: "blue"}], _meta.kiro {askId, askKind: "question", requester {sessionId}}}`. The answer `{action: "answered", answer: "<text>"}` reaches the model as the user's answer; free text not among the options works ("green, actually"). Any other `action` (`accept`, `submit`, `cancel`) or an error reads as "closed without selecting an option". The question's tool call has `_meta.kiro {toolId: "user_input", userInputReason: "general-question"}` and stays `pending` until answered.
    - Without the opt-in: `session/request_permission {toolCall {title: question, status: "pending"}, options: [{optionId: "<toolCallId>-option-<n>", name: "<title>", kind: "allow_once"}], _meta.kiro {askId, askKind: "question"}}`; selecting an option answers with its title. [C] (bundle `handleUserInputViaPermissionRequest`): a question with no options is not sent at all on this path, so a free-text question never reaches the client.
  - `_kiro/secret/{get,store,delete}`
  - `_kiro/terminal/write {sessionId,terminalId,input}`
  - `_kiro/hooks/{list,executeHook,sessionStart}`: client-run hooks, sent with `hooks:{enabled:true}` but without `v2` (read in the 3.9.0 bundle, `createAcpHooksProvider`, `createAcpPreToolUseHookExecutor`, `executeRunCommandHook`). Kiro then registers no profile hooks (`registerAgentProfileHooks` needs `v2Hooks`), and the client supplies and runs them:
    - `_kiro/hooks/list {trigger,sessionId,toolId?,toolTags?}` → `{hooks:[{id,name,approved?,action:{type:"runCommand",command,timeout?}|{type:"askAgent",prompt}}]}`. Sent before and after every tool call (`preToolUse`, `postToolUse`) and at other triggers.
    - `_kiro/hooks/sessionStart {trigger,sessionId}` → `{results}`: results the client already computed.
    - `_kiro/hooks/executeHook {hookId,hookName,command,sessionId,userPrompt,operationId,timeout?}` → `{output?,exitCode,cancelled?}`. For `preToolUse`, `userPrompt` is the tool input as JSON. A hook without `approved` first asks through `session/request_permission` (`kind:"hook_approval"`, Allow/Deny).
    - A failed `list` or `executeHook` request skips the hook (fail-open). A `preToolUse` result does not block the call: its output and exit code go to the model as a message.
  - `_kiro/fs/*`, `_kiro/search/*`
  - `_kiro/tool/{get_diagnostics,semantic_rename,smart_relocate}`, `_kiro/workspace/{active_file,currently_open_files}` (IDE helpers)

### Agent→client notifications [C]
- `session/update`
- Extension notifications:
  - system and sessions: `_kiro/system/notify {level,message,sessionId?}`, `_kiro/session/notify` (inter-session messages), `_kiro/sessions/changed` (roster)
  - configuration: `_kiro/configuration/state`
  - MCP: `_kiro/mcp/status`, `_kiro/mcp/oauthCompleted`, `_kiro/mcp/governance_disabled`
  - tools and jobs: `_kiro/tools/didChange {sessionId,tags}`, `_kiro/tools/content_chunk`, `_kiro/job/update`
  - errors and policy: `_kiro/error/rate_limit {sessionId,message}` (on `InsufficientModelCapacityError` or `HighLoadError`), `_kiro/policy/{changed,error}`, `_kiro/governance/state`
  - Live (3.11.0, 2026-12-17): `session/set_mode` with an unknown mode id sends `_kiro/customAgent/not_found {sessionId, requestedAgent, fallbackAgent:"vibe"}`. A client MCP server whose command does not exist goes `connecting` then `failed` in `_kiro/mcp/status {servers:[{name, status, failedAuthorization:false, errorMessage:"spawn /nonexistent/mcp-server ENOENT"}]}`; Kiro resends the whole list on every change, some without `sessionId`. BotDepot shows these, rate limits, `system/notify`, `customAgent/config_error` and `policy/error` as notices.
  - custom agents: `_kiro/customAgent/{config_error,not_found}`
  - hooks: `_kiro/hooks/{didChange,cancel}`
  - specs: `_kiro/spec/{taskStatusChanged,phaseCheckpoint}`
  - workflows: `_kiro/workflow/*` events (`run_start`, `node_start`, `node_complete`, `node_failed`, `node_paused`, `paused`, `run_complete`, `loop_iteration`, `steps_queued`, `watch_poll`, `recipes_changed`)
  - code and knowledge: `_kiro/codeIntelligence/indexStatus`, `_kiro/codeReview/changed`, `_kiro/code_references`, `_kiro/knowledge/indexing{Started,Completed}`
  - memory: `_kiro/memory/{changed,syncStatus}`
  - safety and sandbox: `_kiro/safety/{statusChanged,propertiesChanged}`, `_kiro/sandbox/status`
  - other: `_kiro/c2s/view/changed`, `_kiro/powers/items_changed`, `_kiro/progressive_context/items_changed`, `_kiro/steering/documents_changed`, `_kiro/environment/changed`

---

## 3. Session lifecycle

### session/new (@17753311)
Params read [C]:
- `cwd` (absolute), `additionalDirectories`, `mcpServers`.
- `_meta.kiro` schema (`Aee` @17636132): `modeId` (default `"vibe"`; [L] without it, `kiro-cli acp` starts in the user's `chat.defaultAgent`), `modelId`, `effortLevel`, `overrideSessionId`, `shellType`, `idempotent` (create-or-load), `noReplay`, `settings`, `workflow`, `repositories`, `kiroInstanceId`, `kiroSessionId`, `firstMessageWaitMs`, `replayLimit`, `filter.workflowSessions`, `introspectArtifactsPath`, `steering[{name,inclusion,fileMatchPattern,content}]`, `customAgents[]`, `createdReason`, `titleSetByUser`, `isEmptyWorkspace`, `policyPreset[]`, `language`, `nonInteractive`, `shellEnvironment`, `autoCompactionThreshold`, `sessionSource`, `executionTarget`.
- Errors: a duplicate id with exclusive create gives `InvalidClientError -32600 "Session already exists"`.
- [C] Client steering (`gwt`): each `steering` item is `{name (min 1, unique), inclusion: "always"|"fileMatch"|"manual", fileMatchPattern?, content (max 1e6)}`, at most 100; invalid or duplicate items are dropped with a warning. They join the session's steering documents, and `always` ones go into the system prompt ("# Additional Instructions"). They are kept in the live session state only: `session/load` takes them from its own `_meta.kiro.steering`, and `session/fork` ignores them. Checked in KAS 3.7.1 on Linux, 2026-11-30.
- [L] `config_option_update` for the new session (its default model and mode) can arrive before the `session/new` response. A BotDepot log showed the defaults recorded 35 ms before the response; a client that reapplies its own values must not treat this update as the user's choice.
- [L] Kiro titles a new session from its first prompt, so text prepended to that prompt shows briefly as the title. [T] Two titles arrive per new session: the prompt's first line, capitalized and cut to 50 characters, within about 40 ms of the prompt, then a short generated title about 1 s later.

Response [C] (@17766483):
```
{sessionId, modes:{availableModes,currentModeId}, configOptions,
 _meta:{...metadata fields, modelId, source:"local", memoryConfig?, repositories?, policyErrors?,
        kiro:{presetStores,...,sessionRelationships}}}
```
There is no `models` field. The model is selected only through configOption `model`.

Built-in modes (`getBuiltinModes` @17628133):
- `vibe` (Default), `spec`, `quick-spec`, `bug-fix`, `plan`, `autonomous`, `default-v2`
- plus custom agents (global, workspace, client).
- Each mode carries `_meta.kiro.{source,resource,welcomeMessage?}`.

configOption ids (`buildConfigOptions` @17631458; all `type:"select"`):
| id | category | values |
|---|---|---|
| `mode` | mode | mode ids |
| `model` | model | model ids; option `_meta.kiro{rateMultiplier,rateUnit,hasEffort,effortLevels,defaultEffortLevel,thinkingToggleable,defaultThinkingEnabled,isDefaultModel}` |
| `effortLevel` | thought_level | low/medium/high/xhigh/max (model-dependent) |
| `thinking` | thinking | on/off (if toggleable) |
| `memoryReflection` | — | on/off (when memory is configured) |
| `autopilot` | — | on (Autopilot) / off (Supervised); off adds a "Review changes" request after file changes, tool permissions are unaffected (§9) |
| `workflowLaunch` | — | when-asked/large-tasks/delegate-all (when offered) |
| `sessionToolsMessaging` [T] | — | on/off |
| `codeReviewLaunch` | — | when-asked/before-pr/autofix |
| `contentCollection` | — | enabled/disabled |
| `approveForMe` | — | files/on/off (only with client `approveForMeOption` and `KIRO_TRUST_CLASSIFIER_MODE=enforce`) |

`_kiro/config/template` also returns `outputStyle` (category output_style, `_meta.kiro.promptScoped`): default/proactive/concise/explanatory/learning. `set_config_option` additionally accepts sandbox ids (`sandbox`, `sandboxNetworkMode`, `sandboxFsMode`, `mcpSandboxing`) and `_meta.kiro.mcpServers`, which replaces the client MCP set. The response is `{configOptions}`, and KAS broadcasts `config_option_update`.

### session/load (@17826089)
- [C] `_meta.kiro.requireExisting:true` (strict): an unknown id gives `SessionNotFoundError -32000`. Without it, loading an unknown id creates an empty session (`session.load.create_uncreated`).
- [C] Replay (unless `noReplay`) runs before the response returns.
- [C] Every update is marked `_meta.kiro.replay:true`.
- [C] What is replayed (`convertMessage` @15227539):

  | Recorded item | Replayed as |
  |---|---|
  | user message | `user_message_chunk`: text (or `displayText`), then each image, then documents as `resource{blob,uri:name,mimeType}`. `_meta.kiro{messageId,timestamp,source?:"steer"}` |
  | assistant message | `agent_message_chunk` |
  | reasoning | `agent_thought_chunk` |
  | tool call | `tool_call` |
  | tool result | `tool_call_update` |
  | sub-agent start | `tool_call` kind other, "Sub-agent: X", `_meta.kiro.kind:"agent-subtask"` |
  | sub-agent end | `tool_call_update` |
  | pending interaction / resolution | `pending_interaction` / `interaction_resolved` |
  | other recorded events | `turn_start`, `turn_end`, `turn_completion` (usage), `steering_inclusion`, `hook_update`, `summarization_separator`, `summary_message`, `context_usage`, `display_error`, `model_fallback`, `model_routed`, `turn_timing`, `recap`, `suggested_prompts` |

  Sub-execution transcripts are inlined. After the replay KAS sends a `session_usage` update.
- [C] Not replayed: plan (KAS never emits `plan`), system/agent notes, errors, mode changes.
- [C] `_meta.kiro.replayLimit:N` windows the replay. The response then carries `_meta.replayWindow{hasMore,remainingOlder,oldestLoadedMessageId}`. Page further with `_kiro/session/history`.
- [C] After load KAS sends a catch-up burst: `_kiro/mcp/status`, `_kiro/sandbox/status`, powers, `available_commands_update`, steering and hooks lists, running jobs, `queued`/`focus_update`, available tools and models.
- [C] Response:
  ```
  {modes, configOptions,
   _meta:{agentMode, memoryConfig?,
          contextUsage{summarizationThreshold,truncationThreshold,usagePercentage?},
          createdAt, id, lastModifiedAt, title, workspacePaths, source,
          executionTarget, parentSessionId?, forkedAtMessageId?, createdReason?,
          repositories?, policyErrors?, replayWindow?,
          kiro{presetStores, loadTiming?, sessionRelationships}}}
  ```
- [C] Client `mcpServers` on a load of an already-resident session are ignored ("resident join keeps the client servers").
- [I] Not restored: in-flight turns. An abandoned prompt gets a synthesized `turn_start`/`turn_end` with `boundarySource:"recovered"`.

### session/list (@17742834)
- [C] Params: `cwd?` and `_meta.kiro{sessionSource:"local"|"remote"|"all", listScope:"workspace"|"user"|"both", isEmptyWorkspace, additionalDirectories, filter{subagentOf?, workflowSessions?:"include"|"exclude"}}`.
- [C] No pagination: `cursor` is ignored and `nextCursor` is never returned. Rows are sorted by `lastModifiedAt` descending.
- [C] Row: `{sessionId, cwd, title, updatedAt, additionalDirectories?, _meta.kiro{agentMode,createdAt,source,executionTarget,status,parentSessionId?,description?,repositories?,…,sessionRelationships}}`. A degraded remote source adds `_meta.kiro.warnings`.

### session/fork (@17847273)
- [C] Params: `{sessionId,cwd,additionalDirectories?,mcpServers?,_meta.kiro{messageId?,title?,modeId?,titleSetByUser?,createdReason?}}`.
- [C] Fork point (`resolveForkPoint` @8520875):
  - No `messageId`: forks at the last message.
  - With a `messageId`: KAS truncates through that message. If it is a user prompt, the fork includes that prompt's whole turn, through `turn_end`. Open tool calls are dropped.
  - Unknown id: error `MESSAGE_NOT_FOUND`.
- [C] Where a client gets message ids:
  - replayed `user_message_chunk`/`agent_*` `_meta.kiro.messageId`
  - live `session_info_update` kind `user_message_id_assigned {userMessageId}`
  - `turn_end` `messageId`
- [C] There is no `cursor_update` and no cursor mechanism.
- [C] Response: `{sessionId, configOptions?, modes?}`. The new session is not loaded; the client must call session/load. The new record carries `parentSessionId` and `forkedAtMessageId`. Snapshots, sub-executions, tool outputs and diagrams are copied. Cloud sessions are refused with `RemoteSessionUnsupportedError`.

### Cancel semantics (@17849048)
[C] `session/cancel` aborts the turn and the policy authority, and stops subagent jobs. Unread steering is cleared while unread workflow notifications are kept, then the session is re-woken with those notifications. KAS sends `_kiro/hooks/cancel` if client hooks are enabled. The running prompt resolves `{stopReason:"cancelled"}`.

### Errors and locking [C]
| Error | Code | Notes |
|---|---|---|
| `SessionNotFoundError` | -32000 | |
| `SessionBusyError` | -32002 | |
| `InvalidParamsError` | -32602 | |
| `SessionHeldElsewhereError` | -32000 | `data{errorType,retryErrorType:"CLIENT_ERROR"}`, "This session is open in X, which owns its execution…". Another process holds the session lease. |
| `SignInRequiredError` | -32000 | `data.retryErrorType:"CLIENT_ERROR"` |
| `ModelRegistryUnavailable` / `ModelRegistryUnauthenticated` / `ModelRegistryAccessDenied` | -32000 | |
| `McpServersNotReadyError` | -32000 | |

Prompt failure errors carry `data.errorType` and `data.retryErrorType` (`CLIENT_ERROR` or `SERVER_ERROR`).

Prompt `stopReason` values: `end_turn`, `cancelled`, `refusal`, `max_tokens`, `max_turn_requests`.

### Persistence [C]
- Root: `$KIRO_HOME` (absolute, not home itself) or `~/.kiro`, then `/sessions/`.
- Layout: `<bucket>/<sessionId>/`, where `<bucket>` is the first 16 hex chars of sha256(sorted normalized workspace paths), or `_global` for no workspace.
- Files per session: `session.json` (0600), `messages.jsonl`, `sub-executions/<id>.jsonl`, `tool-outputs/`, `diagrams/`, `fitted-images/`. A folder index lives in `~/.kiro/session-index/`.
- `session.json` fields: `schemaVersion "1.0.0"`, `dataModelVersion 1`, `id`, `title`, `titleSetByUser`, `agentMode`, `workspacePaths`, `createdAt`, `lastModifiedAt`, `modelId`/`modelNamedBy`, `effortLevel`, `thinkingEnabled`, `memoryConfig*`, `disableAutoCompaction`, `ftaEnabled`, `workflowsEnabled`, `specPlanEnabled`, `specWorkflow`, `repositories`, `rootConversationId`, `parentSessionId`, `forkedAtMessageId`, `createdReason`, `executionTarget`, `approveForMe`, `status`, `rootPaths`, `_meta`.

---

## 4. session/update

Emitted kinds [C]: `user_message_chunk`, `agent_message_chunk`, `agent_thought_chunk`, `tool_call`, `tool_call_update`, `available_commands_update`, `current_mode_update`, `config_option_update`, `session_info_update`.

Never emitted: `plan`, `usage_update`, `plan_update`.

`current_mode_update` is sent only for agent-initiated mode transitions. A user `set_mode` produces `config_option_update` instead.

### `session_info_update`
Built by `wa()` (@15201962). The payload is `_meta.kiro{kind,...}` plus legacy mirror fields. Kinds:

| Kind | Fields / notes |
|---|---|
| `turn_start` | |
| `turn_end` | `{stopReason,stopDetails?,messageId,boundarySource}` |
| `turn_completion` | `{promptTurnSummaries,elapsedTime,status,requestIds?,throughput?,recoveries?,contextBreakdown?,executionId,turnId}` |
| `session_usage` | `{credits:[{usage,unit,unitPlural}]}`. Usage is reported in credits, not tokens. |
| `turn_timing` | `{ttft}` |
| `context_usage` | `{usagePercentage,breakdown?}`, with legacy `contextUsage{usagePercentage,summarizationThreshold}` |
| `summarization_started` / `summarization_failed{reason}` / `summarization_completed{conversationSummary,truncated}` / `summarization_separator` / `summary_message{content}` | |
| `steering_queued` / `steering_injected` / `steering_cleared` | see §8 |
| `steering_inclusion` | `{steeringDocuments,agentSubtaskId?}` |
| `user_message_id_assigned` | `{userMessageId}` |
| `pending_interaction` / `interaction_resolved` | |
| `hook_update` | |
| `display_error` | `{message,errorType,retryErrorType?}` |
| `model_fallback` | `{from,to?,scope?,trigger,reason?}` |
| `model_routed` | |
| `queued` | `{activeSessionId}` (waiting for an execution slot) |
| `recap` | `{text}` |
| `suggested_prompts` | `{prompts}` |
| `focus_update` | `{title,description,status}`; also sets the standard `title` |
| `checkpoint_restore_availability`, `network_configuration`, `repositories_update`, `session_index_update` | |

Unrecognized metadata keys are sent as `_meta.kiro{[key]:value}`.

### available_commands_update [C]
- Built by `SlashCommandManager` (@16816544). Command shape: `{name,description,input:{hint},_meta.kiro{type,contextQuery?,commandId?,resource?,arguments?}}`.
- Command sources and their `type`:

  | type | Source | Input hint |
  |---|---|---|
  | `steering` | steering docs | |
  | `custom-agent` | custom agents | "task to delegate" |
  | `skill` | skills and power skills | |
  | `workflow` | `workflow-run`, `workflow-resume`, `workflow-status`, `workflow-cancel` (when workflows are on); `goal` (when the `goal` setting is on) | |
  | `prompt` | prompts from `<ws>/.kiro/prompts/*.md` and `~/.kiro/prompts/*.md`, MCP prompts, bundled prompts | from `$ARGUMENTS` / `${1..10}` |

- [C] No `/clear`, `/compact` or `/help` built-ins.
- [C] Prompts starting with "/": `parsePromptInvocation` splits name and args (quote-aware). If the name is a prompt-type command and no non-prompt command claims the name, the body is expanded server-side. A `/goal` text launches the goal workflow when enabled.
- [I] Other `/x` texts go to the model as-is, with the command list as hints.

### Prompt content [C] (`extractContentFromPrompt` @17921881)
- `text`: joined with newlines.
- `image`: accepted.
- `resource` with `blob`: accepted only for pdf, csv, doc, docx, xls, xlsx, html, txt and md mime types.
- `resource` with `text`: becomes a context item.
- `resource_link` and `audio`: silently dropped.
- A prompt with only text resources, or with empty text, returns `end_turn` immediately.

Prompt `_meta.kiro` read: `displayText`, `userMessageTag`, `outputStyle`, `workspaceRoots`, `agentInitiated`, `taskId`, `title`, `inputDocuments`, `visibility`.

---

## 5. Permissions and tool calls

### Tool approval request [C] (@15541231)
- Options (`buildPermissionOptions`):
  - `{optionId:"accept",name:"Allow",kind:"allow_once"}`
  - `always-accept` (allow_always), offered when scopes exist and `askType` is not explicit
  - `{optionId:"reject",name:"Deny",kind:"reject_once"}`
  - `always-reject` (reject_always)
- `toolCall`: `{toolCallId,status:"pending",title,locations?,content?}`.
- Request `_meta.kiro`: `toolId`, `command`, `agentManagesTrust`, `disclosedContext`, `workflowWatch`, `trustClassifier`, `autoApproval`, `workflowPlan`, `sendMessage`, `createSession`, `consent{…,scopes}`, `consentRound`, `mcpTool{identity{serverName,toolName},annotations?}`.
- Response `_meta.kiro` read:
  - `consent{scope:"session"|"launching-session"|"workspace"|"user",resource?,workspaceRoot?}`, used for allow_always and reject_always. The default scope is session.
  - `rejectionReason` (with reject_once)
  - `editedCommand`: replaces the command
  - `fileDecisions`
- Other approval kinds use only allow_once and reject_once:
  - `hook_approval`, `hook_ask`
  - `safety_override`: "Keep blocked" / "Allow anyway"
  - `turn_approval`: "Accept changes" / "Reject changes"
  - plan approval

### Tool calls [C]
- `kind`: read, edit, delete, move, search, fetch, execute, think, switch_mode, other. read/edit/delete/move always carry `locations`.
- `content`:
  - edit: `{type:"diff",path,newText,oldText?}`, skipped above 200k chars
  - client terminal: `{type:"terminal",terminalId}`
  - otherwise text
  - up to 5 images
- `rawInput` and `rawOutput` are capped and truncated.
- `_meta.kiro` on tool calls: `messageId`, `timestamp`, `executionId`, `turnId`, `toolId`, `serverName`, `agentSubtaskId`, `checkpoint{original,modified,local,fileChanges}`, `reverted`, `trustClassifier`, `trustClassifierApproved`, `movedToJob`, `stopReason`.
- [C] The string `failureReason` appears only in workflow node state, not on tool calls. Failures are reported as `status:"failed"` with `rawOutput` holding the error message.
- `user_input` questions are sent as a tool_call with `_meta.kiro{toolId:"user_input",userInputOptions?,userInputReason?}`.

---

## 6. MCP [C]
- Client `mcpServers` (`parseClientMcpServers` @7898454):
  - stdio `{name,command,args,env[]}`, http/sse `{type,name,url,headers[]}`.
  - `type:"acp"` is rejected as unsupported.
  - A server's `_meta.kiro` may carry extra Kiro mcp.json fields, except command, args, env, url, headers and disabled.
- Client servers are tier "client" (rank 3) and merge with user, workspace, power (`.kiro/settings/mcp.json`), profile and builtin servers.
- The client set is applied on create and cold load. On a resident join it is ignored. It can be changed with `set_config_option _meta.kiro.mcpServers`.
- `_kiro/mcp/status {sessionId,servers[...,_meta.kiro.resource],identityProvider?,accessMode?,registryServers?,…}` is sent on change and after load.
- OAuth: KAS opens the browser through `_kiro/openExternalUrl`, sends `_kiro/mcp/oauthCompleted` when done, and stores client secrets with `_kiro/mcp/oauth/*` when the client has `secretStorage`.
- `_kiro/mcp/toggle` enables or disables the MCP subsystem.

---

## 7. Other client-relevant behavior
- Auth order: host-callback, then `KIRO_API_KEY`, then `--auth=acp-callback` (`_kiro/auth/getAccessToken`), then machine token file, then `tokenPath`, then `~/.aws/sso/cache/kiro-auth-token.json`. When credentials are absent, `session/prompt` fails with `SignInRequiredError`.
- Subagents run as tool_calls with `agentSubtaskId`, and their own updates stream on the parent session (see §9). The client `subagentSessions` opt-in did not change that stream [L]; it may only affect `session/list filter.subagentOf` [I].
- Background jobs: `_kiro/job/update` notifications and `_kiro/job/*` requests. `autoMoveToBackground` is advertised.
- Multiple clients can attach. User chunks are echoed to other subscribers, and `_kiro/sessions/changed` reports the session roster.
- Rate limits: `_kiro/error/rate_limit` plus an error agent_message_chunk.

---

## 8. Steering and mid-turn messages [C]

There are two ways to send a message while a turn runs.

### A. `_session/steer` ext request (@~17751000)
Not listed in `extensionMethods`, but handled.
- Params: `{sessionId:string, message:string(non-empty), messageId?:string}`. Errors are plain `Error`s: missing session, unknown session, empty message.
- [C] The id is rewritten: `fE("user", messageId)` (@7607621) prefixes `steer-` unless it already starts with it (`notify-` for notifications), and a missing id becomes `steer-<uuid>`. The result and every `steering_*` update carry the prefixed id.
- A message matching `^\s*\[notification/(info|success|warning|error)\]` is treated as a notification, not a user message.
- Flow:
  1. KAS persists a `user` row with `source:"steer"`.
  2. It appends the message to the session `steeringBuffer`.
  3. It broadcasts `session_info_update _meta.kiro{kind:"steering_queued",messageId,content,notificationSeverity?}`.
- Result: `{queued:true,messageId}`, or `{queued:false,messageId,dropped:"epoch_changed"}` when a turn boundary or clear happened during persistence.
- [I] A steer sent while idle stays buffered for the next turn. It does not start a turn itself.

`_session/steer/clear {sessionId}` → `{cleared:true,messageIds}`. It clears the buffer and emits `steering_cleared{messageIds}`.

### B. A second `session/prompt` during a running turn (promptResident/runAdmittedPrompt @17786939–17801700)
- The running prompt counts as an "older visible prompt".
- A new prompt waits until the older one has started execution, then:
  - **Text only** (no images, documents or context items): `steerIntoRunningTurn`. KAS appends to the steering buffer, emits `steering_queued{messageId,content}`, persists a `source:"steer"` row, and returns `{stopReason:"end_turn"}` immediately. The original prompt's turn continues and later returns its own stopReason.
  - **With attachments**: KAS aborts the running execution (`abortActiveExecutionsForSessionAndWait`) and the new prompt runs as a fresh turn. The earlier prompt then resolves `cancelled`.

### Injection point and ordering
- The `LiveSteeringHook` (`iCs` @9262179) drains unread steering at the start of every MODEL_INVOKE. That is after the previous step's tool results and before the next model call, so steering never splits a tool call.
- At turn end, unread steering loops the turn back through MODEL_INVOKE. The steer is answered in the same turn.
- Each consumed steer emits `session_info_update kind:"steering_injected"{messageId,content,notificationSeverity?,notification?}`, once per messageId.
- KAS persists a synthetic user row with `syntheticUserMessageReason:"steering-injection"` and `steeringConsumedIds`. [L] In Kiro's `messages.jsonl` (2026-12-11) its text wraps the steer in `<user_message …>` and asks the model to end its work with a note in the exact format `[STEERING steer-<id>: <what it did or why it did not apply>]`. [T] Replies carry such paragraphs: BotDepot stored a note on 15 of 32 delivered steers.
- On replay, steered messages show as `user_message_chunk` with `_meta.kiro.source:"steer"`.

### Cancel
- `session/cancel` clears unread user steers and emits `steering_cleared{messageIds}`. Unread workflow and job notifications are kept and re-woken.
- If persisting a steer fails before it is read, the steer is withdrawn and `steering_cleared` is emitted.
- Steering in subagents: injected steers may be forwarded to the parent (`forwardToParent`).

---

## 9. Observed live (logged in, Kiro CLI 3.7.1, 2026-11-30) [L]

Probed with a plain ACP client and through BotDepot, on `claude-haiku-5.5`. **[L]** = observed live.

- `initialize` with `clientCapabilities._meta.kiro.approveForMeOption: true` adds config option `approveForMe` (see "Modes, permissions and MCP tools" below). `autopilot` (`on` Autopilot / `off` Supervised) is offered either way.
- `sessionCapabilities.fork` is `{ _meta: { kiro: { messageId: true } } }`; `_kiro/session/compact` is in `extensionMethods`.
- Each prompt gets `session_info_update` `user_message_id_assigned{userMessageId}` first, and `turn_end{messageId:"<executionId>-turn-end"}` last.
- `session/fork` with `_meta.kiro.messageId`:
  - keeps that message: a user message id keeps its whole turn; a `turn_end` id keeps everything through that turn.
  - the fork can be prompted without `session/load`.
  - the fork starts on the default model (`auto`) and effort, not the source's.
  - after a compaction, a message id from before it fails with `-32603 Internal error`, `data.details: "Message \"…\" not found"`. Message ids after the compaction still fork.
- `context_usage` comes as `{usagePercentage}` (percent, not a fraction), often twice in a row (with and without `breakdown`). `session_usage` comes as `credits[{usage,unit:"credit",unitPlural:"credits"}]` after each turn and is cumulative.
- Permission request (`session/request_permission`):
  - `toolCall` carries only `{toolCallId,status,title}`: the title is the command, and there is no `rawInput`.
  - `_meta.kiro` has `command`, `consent{capability,resource,askType,triggeringResource,workspaceRoot,scopes:["session","workspace","user"]}`, `consentRound`, `askId`, `askKind:"tool_call_approval"`.
- Answering `always-accept` with `_meta.kiro.consent.scope:"session"` is applied: the following `interaction_resolved` reports `consentOutcome{scope:"session",applied:true}`. Without a scope, a plain `accept` reports `{scope:"invocation",applied:false}`.
- `_kiro/session/compact {sessionId}` returns `{success:true}` and sends `summarization_completed` and a fresh `context_usage` (`summarizationThreshold: 80`).
- Sub-agents (Kiro CLI 3.10.1, 2026-12-10): everything a sub-agent does arrives on the parent's `sessionId`, between its start and end updates:
  - The sub-agent call is a `tool_call` "Sub-agent: <name>" with `_meta.kiro{kind:"agent-subtask",agentSubtaskId}`. Its completing `tool_call_update` has the sub-agent's final report in `rawOutput`.
  - The sub-agent's `tool_call`/`tool_call_update`, `agent_thought_chunk`, `agent_message_chunk` and `steering_inclusion` carry the same `_meta.kiro.agentSubtaskId`. Its final report thus arrives twice: as tagged message chunks and in `rawOutput`.
  - The parent's own updates have no `agentSubtaskId`.
  - The stream was the same with and without `clientCapabilities._meta.kiro.subagentSessions: true`. No child session or extra method appeared.
  - Kiro stores the sub-agent transcript separately (`sub-executions/<subSessionId>.jsonl`, `sub_agent_start`/`sub_agent_complete` in the parent's `messages.jsonl`).
- Agent hooks (Kiro CLI 3.10.1, 2026-12-10): a workspace agent with `agentSpawn` and `preToolUse` hooks (`write` and `shell` matchers; the hook exits 2 for a path containing "blocked"), selected with `session/set_config_option {configId:"mode"}`, prompted to write two files and run one command. `clientCapabilities._meta.kiro.hooks`:
  - absent: no hook runs, and both files are written.
  - `{enabled:true}`: Kiro sends `_kiro/hooks/list` and `_kiro/hooks/sessionStart` to the client (client-run hooks). When the client answers `-32601`, no hook runs and both files are written.
  - `{enabled:true,v2:true}`: Kiro runs the hooks itself and sends no `_kiro/hooks/*` request. `agentSpawn` fires once, `preToolUse` fires for each of the three calls, and exit 2 blocks the second write.

### Modes, permissions and MCP tools [L]

Probed on 2026-11-30 through BotDepot's `connectAcpAgent` and `ProcessAgentTransport`, on `claude-haiku-5.5`, in empty temporary directories, plus non-interactive `kiro-cli chat` runs.

Modes:
- `vibe` is the built-in default mode: plain chat and coding with Kiro's own system prompt, no `tools` allowlist, and no permission rules beyond Kiro's defaults. The other built-in modes (`spec`, `quick-spec`, `bug-fix`, `plan`, `autonomous`, `default-v2`) add workflows; custom agents from `~/.kiro/agents/` and `<ws>/.kiro/agents/` join the same mode list.
- `session/new` starts in the user's `chat.defaultAgent` (`~/.kiro/settings/cli.json`), not in `vibe`: with `"chat.defaultAgent": "kiro"`, a new session reports `mode=kiro`.
- In the terminal UI the same mode is `kiro-cli chat --agent vibe` or `--agent kiro_default` (both start; an unknown name exits with `agent "…" not found`). The UI maps the agent names `default` and `vibe` to each other. `/agent swap` switches agents in a running chat [I].

`approveForMe` ("Approve for me", no category, values `files` "Follow permission files" (default), `on`, `off`):
- KAS offers it only when its environment has `KIRO_TRUST_CLASSIFIER_MODE=enforce` [C] (`resolveClassifierMode`; `hasApproveForMeOption` also needs the client opt-in and a top-level session). `kiro-cli chat` sets the variable for its KAS child; `kiro-cli acp` does not. An agent BotDepot launches gets the option only when the variable is in its environment. The built-in `kiro` agent sets it (`builtinAgents` in `src/server/agent/agent-commands.ts`) unless `agents.kiro.env` replaces its env; with `botdepot attach`, set it on the command: `KIRO_TRUST_CLASSIFIER_MODE=enforce botdepot attach -- kiro-cli acp --agent-engine v3`.
  [L] With the variable the option is offered; with it removed from the environment it is not.
- `on` applies the `approve-for-me` preset [C]: "Let the trust classifier approve what no rule settles; allow workspace edits and read-only shell". [L] In `vibe` it let a workspace file write and `touch probe.txt && ls` run without a permission request.
- A call the classifier approves sends no permission request; its `tool_call_update`s (not the first `tool_call`) carry `_meta.kiro.trustClassifierApproved: true`.
- A custom agent can send unsettled actions to the classifier itself with a `capability: all, effect: evaluate` rule.

`autopilot` does not decide tool permissions, despite its description "Agent executes tools without confirmation" [C][L]:
- It sets the session's autonomy mode (`Autopilot` / `Supervised`), which decides only whether file changes wait for review.
- [L] In `vibe` with `approveForMe: files`, a shell command and a file write each ask through `session/request_permission` (`accept`, `always-accept`, `reject`, `always-reject`), whether `autopilot` is `on` or `off`.
- [L] `off` (Supervised) adds a second request after each file change, title "Review changes", options `accept`/`reject` only. `on` skips only that request.
- [L] A custom agent whose permission rules allow its tools asked nothing even with `autopilot: off`.

Client MCP servers and custom agents [L]:
- A custom agent's `tools` list also filters the servers the client passes in `session/new` `mcpServers`. With a stdio server named `botdepot` exposing `get_guide`:
  - in a custom agent whose `tools` omits `@botdepot/*`, the model does not see the tool and lists only the agent's own servers;
  - in `vibe`, or in a custom agent with `'@botdepot/*'` in `tools`, the model calls it (tool title `@botdepot/get_guide`).
- Each call then asks for permission unless a rule allows it:
  ```yaml
  tools:
  - '@botdepot/*'
  permissions:
    rules:
    - capability: mcp
      match:
      - botdepot/*
      effect: allow
  ```

### Observed in BotDepot timelines (2026-12-02 to 2026-12-11) [T]

21 sessions and about 4,970 tool calls. Every session's recorded config was `claude-opus-5.5` with `approveForMe: on` and `autopilot: on`. The records show final tool call states after BotDepot's normalization, not permission requests or raw `_meta`.

Session and config:
- ACP session ids look like `sess_<uuid>`.
- The offered config options were exactly `mode` (`kiro`, the user's `chat.defaultAgent`), `model`, `effortLevel` (`medium`), `memoryReflection` (`off`), `autopilot`, `sessionToolsMessaging` (`off`), `contentCollection` (`disabled`) and `approveForMe`. `thinking`, `workflowLaunch` and `codeReviewLaunch` were not offered.
- Every rewind point is the previous turn's `turn_end` id, `<uuid>-turn-end`. BotDepot rewound 10 times by forking at one.
- `context_usage` gave context shares from 0.008 to 0.53. `session_usage` gave credits on 934 of 961 usage records; the 27 others had context only.

Tool calls (`kind`, title, `rawInput` keys; `?` = sometimes absent):

| Tool | kind | Title | rawInput | Result |
|---|---|---|---|---|
| shell | execute | `description`, else "Run Command" | `command`, `run_in_background`, `description?`, `cwd?`, `timeout?` | text content `Output:\n…\n\nExit Code: N`; `rawOutput` absent or `{exitCode,message,output}` |
| read | read | "Read File" | `path`, `offset`, `limit` | text content, plus `image` content for images; `rawOutput` absent or `{message}` |
| replace | edit | "Replace in File" | `path`, `oldStr`, `newStr`, `replace_all` | `diff` content; `rawOutput {message:"Replaced text in <path>…"}` |
| write | edit | "Write File", "Append to File" | `path`, `text` | `diff` content (`oldText` always present, empty for a new file); `rawOutput {message}` |
| delete | delete | "Delete File" | `targetFile`, `explanation` | text content, `rawOutput {message}` |
| grep | search | "Grep Search" | `query`, `includePattern?`, `excludePattern?`, `explanation?` | text content |
| file search | search | "File Search" | `query`, `explanation?` | text content |
| list directory | search | "List Directory" | `path`, `depth`, `explanation` (either may be null) | text content |
| MCP tool | other | `@<server>/<tool>` | the tool's arguments | text content; `rawOutput {response,imageBase64Urls,message}`, `{message,response}` on failure |
| load a deferred tool | other | "Tool Load" | `id:"tool::<server>::<tool>"` | text content with JSON `{loaded:[{tool_id,resource_identity,…}]}` |
| call a deferred tool | other | "Tool Call" | `tool_id`, `arguments` | seen only failing: "Tool … has not been loaded yet. Load the schema with load_resource(…)" |
| skill | other | "Loaded skill: <name>" | `id:"skill::<name>"` | text content starting "Skill directory: <path>" |
| sub-agent | other | "Sub-agent: <name>" | `name`, `prompt`, `explanation` | no content; `rawOutput` is the report string |
| config refresh | other | "Fetching your cloud config" | none | no content; `rawOutput {kind:"upToDate"}` |

- Kinds seen: execute, read, edit, delete, search, other. No move, fetch, think or switch_mode.
- Locations (read, edit, delete) carry `path` only, no `line`. Content items were only `diff`, `content` text and `content` image; no `terminal` (BotDepot does not advertise `terminal`).
- Tool call ids: `run_command_<model id>` for shell, `invoke_subagent_<model id>` for sub-agents, the model's id (`toolu_bdrk_…`) for other tools, a UUID for "Fetching your cloud config". Kiro's own log (`~/.kiro/logs/*/kiro.log`, 2026-12-11) names the tool ids `run_command`, `read_file`, `fs_write`, `str_replace`, `grep_search`, `list_directory`, `invoke_sub_agent`, and `mcp_<server>_<tool>` for MCP tools.
- Final statuses were only `completed` (4,787) and `failed` (180); no call ended `cancelled`. A call cancelled before it ran ends `failed` with text "This tool call was cancelled before it ran.", often with no `kind` and the title "Run Command" or "Tool Call". An interrupted call ends `failed` with "This tool was interrupted before it reported a result, so it may or may not have taken effect". A cancelled sub-agent ends `failed` with "Sub-agent execution was cancelled".
- A shell command denied by an agent permission rule ends `failed` with the text `Blocked by a permission rule (deny shell matching "…"); the user did not reject it. Source: agent-profile. Triggered by: "…"` and `Exit Code: -1`.
- `trustClassifierApproved` (BotDepot `autoApproved`) appeared on execute and edit calls only, never on read or search calls.

### Observed live (Kiro CLI 3.10.2, 2026-12-11) [L]

Probed with `pnpm acp-probe` over `ssh <host> 'bash -lc "kiro-cli acp --agent-engine v3"'`, model `claude-haiku-4.5`, `effortLevel: low`, no client `_meta` opt-ins.
- `initialize` has no `agentInfo`. `sessionCapabilities` is `{close, delete, fork, list}`.
- `session/new` config options: `mode` (`vibe`, `spec`, `quick-spec`, `bug-fix`, `plan`, `autonomous`, `semantic_reviewer`, `kiro-sandbox`, `kiro`, plus the user's agents), `model` (`auto`, `claude-opus-5.5` … `claude-haiku-4.5`), `effortLevel` (`low` … `max`), `memoryReflection`, `autopilot`, `sessionToolsMessaging`, `contentCollection`. No `approveForMe` without the opt-in.
- The first prompt runs a "Fetching your cloud config" tool call (kind `other`) before any model output.
- Shell: the `tool_call` title is the model's description ("Create probe file"); the permission request's `toolCall.title` is the command (`touch /tmp/acp-probe-kiro.txt`). Options `accept`, `always-accept`, `reject`, `always-reject`; `_meta.kiro.consent` `{capability:"shell", resource:<command>, askType:"implicit", …}`.
- MCP: the `tool_call` and the permission request are titled `@<server>/<tool>`, kind `other`; `tool_call._meta.kiro.serverName` names the server. The permission request has `_meta.kiro.mcpTool {version:1, identity:{serverName, toolName}}`, `toolId: "mcp_<server>_<tool>"`, and `consent.resource: "<server>/<tool>"`.
- An enterprise `ask` rule for MCP shows in the permission request: `consent {askType:"explicit", matchedRule:{capability:"mcp", effect:"ask"}, source:"enterprise-management", scope:"organization", alwaysAllowUnavailableReason:"managed_rule"}`, `agentManagesTrust: true`, and options `accept`, `reject`, `always-reject` (no `always-accept`).
- A failed MCP call ends `failed` with `rawOutput {response, message:"MCP tool error: …"}` and the message as a text `content` item.

### Use in BotDepot (`src/server/agent/kiro-extension.ts`)
| Kiro | BotDepot |
|---|---|
| `approveForMeOption` opt-in | `clientMeta`; the option shows in the composer's session settings when Kiro offers it (needs `KIRO_TRUST_CLASSIFIER_MODE=enforce`, which the built-in `kiro` agent sets) |
| `hooks: { enabled: true, v2: true }` opt-in | `clientMeta`; Kiro runs the agent's own hooks (`agentSpawn`, `preToolUse`, ...) itself. A hook that exits with code 2 blocks the tool call, so hooks with relative paths need their files under the session's `cwd` |
| `thinking` config option category (not an ACP category) | `configOptions` hook maps it to `model_config`, so it shows with the model |
| `trustClassifierApproved` | `ToolCallState.autoApproved`, an "Approved for you" icon |
| Permission request `_meta.kiro.mcpTool.identity` | `AgentPermissionPrompt.mcpTool`, matched by `permissions.allow` rules |
| `consent.scopes` / `consent.scope` | `PermissionRequest.scopes`, the "Remember “always” for" choice |
| `_meta.kiro.command` | `rawInput.command` on the permission card when `rawInput` is absent |
| `user_message_id_assigned`, `turn_end`, fork by `messageId` | Rewind points and `forkParams` |
| `summarization_completed` | `compacted`: drop rewind points |
| `context_usage`, `session_usage` | `UsageInfo.context.share`, `UsageInfo.cost` in credits |
| `_kiro/session/compact` | extension command `/compact [instructions]` (`value`) |
| `noReplay`, `requireExisting` | `reopenMeta` on `session/load` |
| `_session/steer` | steer route `steer-ext` |
| `agentSubtaskId` on `agent_message_chunk` / `agent_thought_chunk` | dropped; the sub-agent tool call's `rawOutput` holds the report. The sub-agent's own tool calls stay in the parent turn's steps |

BotDepot declares `userInput` and shows `_kiro/userInput` as its question form (`kiroQuestion`). Not used yet: `_kiro/mcp/elicitation`, jobs, checkpoints, workflows, specs, memory, the steering feedback kinds, `_kiro/session/history`, and sub-agent streams (no nested view; see the `agentSubtaskId` row above).
