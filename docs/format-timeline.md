# Timeline JSONL

Each BotDepot session stores its current conversation and metadata as an append-only JSON Lines file (`session.jsonl`). Readers fold the file from first line to last to reconstruct the timeline and the state needed to continue or fork the conversation. `/clear` moves the file to `conversations/` and starts a new one; see [Earlier conversations](#earlier-conversations).

The record schemas align with the [Agent Client Protocol (ACP)](https://agentclientprotocol.com/) where ACP defines a concept (messages, thoughts, tool calls, diffs, content blocks, usage, cursors, session ids). This document references ACP for those shared objects and specifies what BotDepot adds, narrows, or folds when reading a log.

## Storage layout and framing

Session state lives under the BotDepot state directory, resolved in order:

1. `$BOTDEPOT_STATE_DIR`
2. `$XDG_STATE_HOME/botdepot`
3. `~/.local/state/botdepot`

Each session has its own directory:

```text
<state-dir>/sessions/<session-id>/
  session.jsonl          Append-only log of the current conversation and session metadata
  conversations/<id>.jsonl  An earlier conversation's log, moved here by /clear
  conversations/<id>.json   Its summary
  attachments/<id>       Raw bytes for prompt attachments (<uuid>.<ext>)
  artifacts/<id>.json    A submitted figure or file; see format-artifact.md
  artifacts/<id>.data    Raw bytes for file artifacts
```

`session.jsonl` is UTF-8 text with one JSON object per line, terminated by `\n`. Empty lines and lines that fail JSON parsing are skipped so a truncated trailing line after a crash does not invalidate the file.

## Common fields and ACP references

Every record in `session.jsonl` has:

| Field | Type | Meaning |
|---|---|---|
| `type` | string | Record discriminator. |
| `ts` | number | Unix epoch timestamp in milliseconds. |

Timeline item records (`user_message`, `agent_thought`, `agent_message`, `tool_call`, `notice`, `turn_end`) also carry:

| Field | Type | Meaning |
|---|---|---|
| `id` | string | Stable item identifier within the session. UUID for messages, thoughts, and notices; `tool:<toolCallId>` for tool calls. |

ACP concepts referenced by this format:

| BotDepot record / field | ACP reference | Notes |
|---|---|---|
| `agent_thought` | `session/update` (`agent_thought_chunk`) | Concatenated text of a contiguous reasoning block. |
| `agent_message` | `session/update` (`agent_message_chunk`) | Concatenated Markdown text of a contiguous reply block. |
| `tool_call.toolCall` | `session/update` (`tool_call`, `tool_call_update`) | `toolCallId`, `title`, `kind`, `status`, `rawInput`, `rawOutput`, `content`, and `locations` follow ACP tool call objects. BotDepot additions are listed under [Tool call object](#tool-call-object). |
| `usage.usage` | `session/update` (`usage_update`) | Normalized to a `0..1` context `share` plus optional `used`, `size`, and `cost`. |
| `session_info.title` | `session/update` (`session_info_update`) | Also written for initial titles, copies, and user renames (with `byUser: true` when set by the user). |
| `acp_session.acpSessionId` | `session/new`, `session/resume`, `session/load`, `session/fork` | The agent's ACP session id used to reopen or fork the conversation. |
| `rewind_point.point` | `session/update` (`cursor_update`) and `session/fork` | Object with `acpSessionId` and `cursorId` (an ACP cursor id or an extension-specific fork point id). |
| `agent.features` | `initialize` (`agentCapabilities`) | Flattened boolean flags and accepted attachment MIME types derived from ACP capabilities and agent extensions. |

## Record types

### Session metadata and lifecycle

| `type` | Required fields | Optional fields | Meaning |
|---|---|---|---|
| `session` | `id`, `cwd`, `command`, `args`, `ts` | `hostId`, `hostname`, `os`, `homeDir`, `hostCommand`, `hostArgs`, `copiedFrom` | Session header. `args` and `hostArgs` are arrays of strings; `os` is `"linux"` or `"macos"`; `copiedFrom` is an object with `sessionId` and `title`; other fields are strings. `hostCommand` and `hostArgs` record the wrapper command when attached remotely. |
| `agent` | `agentName`, `ts` | `features` | Records the connected agent's display name and capability flags (see [Agent features](#agent-features)). |
| `session_info` | `title`, `ts` | `byUser` | Sets or updates the session title (written for the initial title, copies, agent updates, and user renames). With `byUser: true`, the user set the title (via `--title`, rename, or copy), so later agent titles no longer replace it. |
| `acp_session` | `acpSessionId`, `ts` | | Records the active ACP session id (initial attach, `/clear`, or rewind). |
| `fork_source` | `source`, `ts` | | Present on copied sessions to name the fork target for the copy's first agent (see [Fork and rewind points](#fork-and-rewind-points)). |
| `config` | `values`, `ts` | | Selected config option values (JSON object mapping ACP config option id to string value). |
| `usage` | `usage`, `ts` | | Context window and cost snapshot (see [Usage object](#usage-object)). |

### Timeline items

| `type` | Required fields | Optional fields | Meaning |
|---|---|---|---|
| `user_message` | `id`, `text`, `ts` | `attachments`, `references`, `steered`, `steerNote`, `toGuests`, `command`, `fromSession` | A prompt sent by the user, here or from a teammate's session in a [team chat](protocol-team-chat.md). `steered` marks a prompt injected into an already-running turn (`"pending"`, `"delivered"`, or `"dropped"`); `steerNote` is the agent's note on how it handled that prompt; `toGuests` lists the `@name` values of the addressed teammates without `@`; `command: true` marks text starting with a `/name` the session offered as a slash command when it was sent. See [Attachments, references, and team metadata](#attachments-references-and-team-metadata). |
| `agent_thought` | `id`, `text`, `ts` | | A reasoning block from the agent. |
| `agent_message` | `id`, `text`, `ts` | `completedAt`, `from` | A Markdown reply block or a post from a teammate in a [team chat](protocol-team-chat.md). `completedAt` is Unix ms when streaming ended; `from` identifies the sending session. |
| `tool_call` | `id`, `toolCall`, `ts` | | A tool call (`id` is `tool:<toolCallId>`) with its merged tool call object. |
| `notice` | `id`, `severity`, `message`, `ts` | `details` | A BotDepot or agent status notice, not part of a reply. `severity` is `"info"`, `"warning"`, or `"error"`. `details` is Markdown the reader can open under it, such as the summary a compaction kept. |
| `turn_end` | `id`, `ts` | `stopReason` | The agent's turn ended: its prompt settled, or work it did on its own without a prompt stopped. `stopReason` is the ACP stop reason (`"end_turn"`, `"max_tokens"`, `"max_turn_requests"`, `"refusal"`, `"cancelled"`), absent when the prompt failed. Not shown as an item. |

### History and rewind mutations

| `type` | Required fields | Optional fields | Meaning |
|---|---|---|---|
| `rewind_point` | `itemId`, `point`, `ts` | | Attaches a fork point just before the `user_message` with `itemId`. |
| `rewind` | `itemId`, `ts` | | Truncates the timeline at the `user_message` with `itemId`. |
| `compact` | `ts` | | Marks that the agent compacted its conversation history into a summary. |
| `prompt_history` | `prompts`, `ts` | | The ↑ prompt history the archived logs held, oldest first. Written when `/clear` starts a new log. |
| `conversation_title` | `title`, `ts` | | The agent's latest title for the current conversation, saved in its summary when `/clear` archives it. Logged even when the session keeps a name the user or a team chose. |

### Team chat membership

See [Team Chat over User Turns](protocol-team-chat.md) for how teams work.

| `type` | Required fields | Optional fields | Meaning |
|---|---|---|---|
| `team` | `teamId`, `ts` | | The session joined the team `teamId`, or left its team when `teamId` is `null`. `ts` is when it joined, which orders the members. Each member logs its own. Sessions whose last `team` record has the same `teamId` are teammates. |

## Nested objects

### Agent features

The `features` object on `agent` records:

| Field | Type | Meaning |
|---|---|---|
| `canSteer` | boolean | Agent accepts messages into a running turn. |
| `canRestore` | boolean | Agent supports ACP `session/resume` or `session/load`. |
| `canFork` | boolean | Agent supports ACP `session/fork`. |
| `acceptedAttachmentTypes` | array of string | MIME types accepted as prompt attachments. |

### Usage object

The `usage` object on `usage` records:

| Field | Type | Meaning |
|---|---|---|
| `context` | object (optional) | Context window usage: `share` (number in `0..1`), plus optional `used` and `size` token counts. |
| `cost` | object (optional) | Cumulative session cost: `amount` (number) and `unit` (string, such as `"USD"` or `"credits"`). |

### Attachments, references, and team metadata

**`attachments` element** (on `user_message`):

| Field | Type | Meaning |
|---|---|---|
| `id` | string | Filename `<uuid>.<ext>` stored under `attachments/<id>`. |
| `mimeType` | string | One of `image/png`, `image/jpeg`, `image/webp`, `image/gif`, `text/plain`, `text/markdown`, `application/pdf`. |
| `name` | string | Original filename. |
| `size` | number | Size in bytes. |

**`references` element** (on `user_message`): a text quote, lines quoted from a file, a diagram element picked in the UI, or the context of a submitted page:

| `kind` | Required fields | Optional fields | Meaning |
|---|---|---|---|
| `"quote"` | `text`, `source` | `itemId`, `author`, `fromSessionId`, `wholeReply` | Selected text (or full reply when `wholeReply` is `true`). `source` is `"reply"`, `"prompt"`, `"thought"`, or `"tool"`. `itemId` links back to the source item; `author` and `fromSessionId` identify the sender when quoting across sessions. |
| `"lines"` | `path`, `startLine`, `endLine`, `text` | `artifactId`, `startColumn`, `endColumn`, `fromSessionId`, `rev`, `rendered`, `section`, `anchor` | Lines quoted from a file in the file viewer, 1-based and inclusive; with both columns, exactly those characters. `path` is absolute on the session's host. For a submitted file, `artifactId` names the artifact and `path` is only the file name. `text` is the quoted text as shown. `fromSessionId` names the session whose host owns the file; `rev` is the git commit the file was shown at (a diff's newer side), unset for the file on disk. `rendered` is `true` when `text` was selected in the rendered document, so it can differ from the source lines. `section` is the heading of a quoted section, whose lines are the whole section; `text` is then the heading, and `anchor` its anchor in the file, unset when its text gives none. |
| `"diagram"` | `diagramId`, `elementId`, `label` | `itemId`, `fromSessionId`, `file` | An element inside a diagram artifact (`artifacts/<diagramId>.json`). `label` is the human-readable chip label; `itemId` links to the containing item; `fromSessionId` names the owning session when picked from a teammate's post. `file` (`path`, `startLine`, `endLine`, `rev`, `artifactId`) is the document the diagram is written in; it is then no artifact. |
| `"page-context"` | `artifactId`, `text` | `part`, `fromSessionId` | What the user did in a submitted HTML page, as the page worded it: plain text of at most 10,000 characters, and a mark when it was cut. `part` is `"errors"` when `text` holds the errors the page reported instead, one on each line, and `"earlier"` when it holds the context of earlier visits, the newest last. `fromSessionId` names the session that owns the page. |

**`fromSession`** (on `user_message` the user sent from a teammate's session):

| Field | Type | Meaning |
|---|---|---|
| `sessionId` | string | The teammate's session id. |
| `title` | string | Its title. |
| `name` | string (optional) | Its `@name` without the leading `@`. |

**`from`** (on `agent_message`):

| Field | Type | Meaning |
|---|---|---|
| `sessionId` | string | Sending session id. |
| `name` | string | Sending session `@name` with the leading `@`. |
| `agentName` | string (optional) | Sending agent's display name. |
| `to` | string (optional) | Cross-session recipient: `"you"`, `"@name"`, or `"you in @name"`. |

### Tool call object

The `toolCall` object on `tool_call` records starts from ACP `ToolCall` (`toolCallId`, `title`, `kind`, `status`, `rawInput`, `rawOutput`, `content`, `locations`) with these BotDepot additions:

| Field | Type | Meaning |
|---|---|---|
| `command` | string (optional) | Shell command extracted from `rawInput` (`command`, or the agent's own name for it, such as agy's `CommandLine`). |
| `search` | object (optional) | Object with `query` (string) and optional `scope` (glob or path string), extracted by an agent extension for search calls. |
| `autoApproved` | `true` (optional) | Present when the agent's own reviewer approved the call without asking the user. |
| `startedAt` | number (optional) | Unix epoch milliseconds when the tool call first appeared. |
| `completedAt` | number (optional) | Unix epoch milliseconds when the tool call reached a terminal status (`completed`, `failed`, or `cancelled`). |

Two additional rules apply to `toolCall`:

- `content` accepts ACP tool call content items (`diff`, `terminal`, and `content` wrapping `text`, `image`, `audio`, `resource_link`, or `resource`), plus BotDepot's `{ "type": "session", "sessionId": "..." }` item (with optional `sessionId`) for sub-session links.
- Large `rawOutput` values may be omitted when `content` already carries the tool output.

### Fork and rewind points

**`point`** (on `rewind_point`, and inside `fork_source.source`):

| Field | Type | Meaning |
|---|---|---|
| `acpSessionId` | string | ACP session id to fork from. |
| `cursorId` | string | Cursor or message id where the fork cuts. Required on `rewind_point`; optional in `fork_source.source.point` (when omitted, the whole ACP session is forked). |

**`source`** (on `fork_source`):

| Field | Type | Meaning |
|---|---|---|
| `sourceSessionId` | string | BotDepot session id that was copied. |
| `afterItemId` | string (optional) | Last copied timeline item id; omitted when the copy has no items. |
| `point` | object | Fork point recorded when the copy was created. |

## Log semantics

Because `session.jsonl` is append-only, later records update or supersede earlier ones. Reading a file folds its records from first line to last without re-running any prompts or tool calls:

- **Session header:** A valid file must contain a `session` record.
- **Complete snapshots and upserts:** Timeline item records hold complete text and merged tool state (never streaming deltas). A later record with an existing `id` replaces that item in place, keeping its original position and `ts`.
- **Item order:** an item's first record sets its position: the end of the timeline, or before a pending steer (see below). A tool call is logged when it first appears and again when it settles, so parallel calls keep the order they started in. A reply or thought is logged when it closes, and also with its text so far when another item is added while it streams.
- **Last-write-wins metadata:** `agent`, `config`, `usage`, and `acp_session` replace earlier values. The effective title is the last `session_info.title`, else the last path segment of `cwd`.
- **History mutations:** `rewind` removes the `user_message` matching `itemId`, every timeline item after it, their rewind points, and `usage`. `compact` removes all rewind points while keeping timeline items. `rewind_point` is ignored if `itemId` does not match a present `user_message`.
- **Turns:** a turn ends at its `turn_end`. Agent items after a `turn_end` and before the next `user_message` (or a message that wakes the agent) are work the agent did on its own, shown as a background turn.
- **Fork handoff:** `fork_source` applies only until an `acp_session` record appears.
- **Steered prompts:** A steered `user_message` is logged as `"pending"` when it is sent and again when it is delivered or dropped. While one is pending, a new `agent_thought`, `agent_message`, `tool_call`, or `turn_end` goes before the first pending one, since the agent has not seen it; other items go last. One still pending at end of file is treated as `"dropped"`.
- **Unfinished tool calls:** A `tool_call` whose last record has no terminal status at end of file is treated as `"cancelled"`, without a `completedAt`.
- **Team:** the last `team` record wins. On load, a team with one session left ends, and that session logs a `null`.
- **Prompt history:** `prompt_history` sets the history; later `user_message` records add to it.

## Earlier conversations

`/clear` archives the current conversation once the agent's new ACP session is open, before anything of the new conversation is logged:

1. Write `conversations/<id>.json`, the summary: `id`, `title` (the agent's latest title for the conversation, if it gave one), `firstPrompt` (the first prompt that is not a slash command, else the first, cut to 200 characters), `startedAt`, `endedAt`, `prompts`, `cost`, `acpSessionId` (the ACP session the conversation last ran in), `canRestore` (the agent could reopen ACP sessions), and the `attachmentIds` and `artifactIds` it uses.
2. Write `session.jsonl.next` with the session's state as fresh records: `session` (with `copiedFrom` and the original `ts`), `agent`, `session_info`, `config`, `team` when it is in one (with the `ts` it joined at), `prompt_history`, `acp_session`.
3. Rename `session.jsonl` to `conversations/<id>.jsonl`.
4. Rename `session.jsonl.next` to `session.jsonl`.

A conversation holding only notices is not archived; step 3 is skipped and step 4 replaces its log. On load, a `session.jsonl.next` replaces a missing `session.jsonl` and is deleted beside an existing one, and a summary without its `.jsonl` is deleted. An archive replays like any log; its session metadata records are stale and ignored.

**Resume** reopens the archive's ACP session first and changes nothing if that fails. Then it archives the current conversation as above, except that the new log holds the replayed archive's conversation right after the `session` header: its timeline items, `rewind_point`s, `usage`, and `conversation_title`. Items a `rewind` had dropped are left out. The session's own records follow, so its `prompt_history` wins over the prompts in those items. Last, the archive's two files are deleted.

**Delete** removes an archive's summary, then its log. Its attachments and artifacts go with it unless a remaining archive lists them or the current conversation uses them: its prompts' attachments and references, its replies' `artifact:` links and `<Diagram>`s, and artifacts updated since its first item.

## Examples

A short session with one turn, a tool call, usage, and a rewind point:

```jsonl
{"type":"session","id":"8a1bbb12","cwd":"/home/alice/app","command":"kiro-cli","args":["acp"],"hostname":"workstation","os":"linux","homeDir":"/home/alice","ts":1775600000000}
{"type":"session_info","title":"app","ts":1775600000000}
{"type":"agent","agentName":"Kiro","features":{"canSteer":true,"canRestore":true,"canFork":true,"canCompact":false,"acceptedAttachmentTypes":["image/png","image/jpeg"]},"ts":1775600000400}
{"type":"acp_session","acpSessionId":"acp-9f31","ts":1775600000450}
{"type":"config","values":{"model":"claude-sonnet-4"},"ts":1775600000500}
{"type":"user_message","id":"0f1c2e3a-0001-4000-8000-000000000001","text":"Check the backoff logic.","ts":1775600001000}
{"type":"rewind_point","itemId":"0f1c2e3a-0001-4000-8000-000000000001","point":{"acpSessionId":"acp-9f31","cursorId":"cur-1"},"ts":1775600001100}
{"type":"agent_thought","id":"0f1c2e3a-0001-4000-8000-000000000002","text":"Inspecting retry.ts for backoff reset.","ts":1775600001500}
{"type":"tool_call","id":"tool:call_1","toolCall":{"toolCallId":"call_1","title":"Read retry.ts","kind":"read","status":"completed","locations":[{"path":"/home/alice/app/src/retry.ts","line":1}],"startedAt":1775600001600,"completedAt":1775600001720},"ts":1775600001600}
{"type":"agent_message","id":"0f1c2e3a-0001-4000-8000-000000000003","text":"`attempt` is never reset after a successful request.","ts":1775600002000,"completedAt":1775600003200,"from":{"sessionId":"8a1bbb12","name":"@app","agentName":"Kiro"}}
{"type":"usage","usage":{"context":{"share":0.06,"used":12000,"size":200000},"cost":{"amount":0.012,"unit":"USD"}},"ts":1775600003210}
{"type":"session_info","title":"Fix backoff reset","ts":1775600003500}
```

A rewind, then the session joins a team and a teammate replies:

```jsonl
{"type":"acp_session","acpSessionId":"acp-9f32","ts":1775600010000}
{"type":"rewind","itemId":"0f1c2e3a-0001-4000-8000-000000000001","ts":1775600010050}
{"type":"team","teamId":"5b0f7c1e-0002-4000-8000-000000000001","ts":1775600020000}
{"type":"user_message","id":"0f1c2e3a-0001-4000-8000-000000000004","text":"@reviewer Check the backoff.","toGuests":["reviewer"],"ts":1775600021000}
{"type":"agent_message","id":"0f1c2e3a-0001-4000-8000-000000000005","text":"Backoff never resets.","ts":1775600025000,"completedAt":1775600025000,"from":{"sessionId":"c4d20019","name":"@reviewer","agentName":"Claude Code","to":"you"}}
```
