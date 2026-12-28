# ACP standard methods by agent

Which standard ACP methods each agent implements, for protocol version 1 (v1, what BotDepot speaks) and version 2 (v2). Extension methods (`_`-prefixed) are in each `acp-capabilities-<agent>.md`.

- Method lists: `@agentclientprotocol/sdk` 2.15.0, `dist/v<n>/schema/index.js` (stable) and `dist/v<n>/unstable/schema/index.js` (unstable: not in the spec yet). Each protocol version has its own stable and unstable list.
- Probed 2026-12-16 with the probe client (see [Probe an agent](#probe-an-agent)), no model use: Claude Code (`@agentclientprotocol/claude-agent-acp` 0.118.1), Copilot (`copilot --acp` 1.0.128), agy (Antigravity ACP Server 1.5.31), Pi (`@openma/pi-acp` 0.1.9, Pi 1.9.0), Kiro (`kiro-cli acp --agent-engine v3` 3.11.0, over ssh).

| Mark | Meaning |
|---|---|
| ✓ | Called and returned a result |
| ✓\* | Called; the agent knows the method but refused the probe's params (code in the note) |
| ✗ | `-32601` Method not found; for Kiro, `-32603` (note 7) |
| adv | Advertised in `initialize`, not called because it changes the login |
| doc | From the agent's capabilities doc, not probed |
| ? | Unknown |

## v1 stable agent methods (client to agent)

| Method | Claude Code | Copilot | agy | Pi | Kiro |
|---|---|---|---|---|---|
| `initialize` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `authenticate` | no methods advertised | adv `copilot-login` | adv `oauth-personal`, `gemini-api-key`, `agent-platform` | adv `api-key:<provider>` (11) | adv `aws-builder-id`, `aws-iam-identity-center` |
| `logout` | adv | adv | adv | adv | not advertised |
| `auth/status` | ✓ | ✗ | ✗ | ✗ | ✗ |
| `session/new` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `session/load` | ✓\* 1 | ✓\* 1 | ✓ | ✓\* 2 | ✓ |
| `session/resume` | ✓\* 1 | ✗ | ✓ | ✓\* 2 | ✗ |
| `session/close` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `session/list` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `session/delete` | ✓ | ✗ | ✗ | ✓ | ✓ |
| `session/set_title` | ✓ | ✗ | ✗ | ✗ | ✗ |
| `session/set_mode` | ✓\* 3 | ✓\* 3 | ✓\* 3 | ✗ | ✓ 8 |
| `session/set_config_option` | ✓\* 3 | ✓\* 3 | ✓\* 3 | ✓\* 3 | ✓ 8 |
| `session/prompt`, `session/cancel` | used by BotDepot | used by BotDepot | used by BotDepot | used by BotDepot | used by BotDepot |

## v1 unstable agent methods (client to agent)

In the unstable schema only: not in the spec yet, may change or go away.

| Method | Claude Code | Copilot | agy | Pi | Kiro |
|---|---|---|---|---|---|
| `session/fork` | ✓ | ✗ | ✓ | ✓\* 4 | ✓ |
| `session/rewind` | ✓\* 5 | ✗ | ✗ | ✗ | ✗ |
| `session/archive`, `session/unarchive` | ✗ | ✗ | ✗ | ✗ | ✗ |
| `session/status` | ✓ | ✗ | ✗ | ✗ | ✗ |
| `session/options` | ✓\* 6 | ✗ | ✗ | ✗ | ✗ |
| `providers/list` | ✓ | ✗ | ✗ | ✗ | ✗ |
| `providers/set`, `providers/disable` | adv | not advertised | not advertised | not advertised | not advertised |
| `quota/status` | ✓ | ✗ | ✗ | ✗ | ✗ |
| `mcp/message` | adv (`mcpCapabilities.acp`) | not advertised | not advertised | not advertised | not advertised |

Notes on both agent tables:

1. `-32002` Resource not found: the probe session had no messages, so the agent had not stored it.
2. `-32602` unknown session, for the same reason.
3. `-32602` for the probe's unknown mode or config id.
4. `-32603` Internal error when forking a session with no messages.
5. `-32602` for an unknown cursor. Only for clients that declare `session.cursors` and `session.rewind`; the probe declared both.
6. `-32602` for `{sessionId}` alone.
7. Kiro answers every method it does not handle, including made-up ones, with `-32603` Internal error and `data.details` "Ext method \"<method>\" has no persistence classification".
8. Accepted the probe's unknown mode and config id without an error.

## v1 client methods (agent to client)

The probe advertises no `fs`, `terminal`, or `elicitation` capability and sends no prompt, so most of these come from the agents' capabilities docs.

| Method | Claude Code | Copilot | agy | Pi | Kiro |
|---|---|---|---|---|---|
| `session/update` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `session/request_permission` | doc | doc | doc | doc, only as a fallback for extension UI | doc |
| `elicitation/create` | doc | doc, when the client declares `elicitation` | doc | doc | ? |
| `fs/read_text_file`, `fs/write_text_file` | doc: not used | ? | ? | doc, with delegation | doc |
| `terminal/*` | doc: not used | ? | ? | doc, with delegation | doc |
| `auth/status_update` | ✓ (pushed after `initialize`) | ? | ? | ? (sends `_auth/status_update`) | ? |

Unstable:

| Method | Claude Code | Copilot | agy | Pi | Kiro |
|---|---|---|---|---|---|
| `quota/status_update` | ✓ (pushed without a client opt-in) | ? | ? | ? | ? |

## v2

`initialize` with `protocolVersion: 2` (2026-12-16). v2 renames the request params to `info` and `capabilities` and the result fields to `info` and `capabilities`.

| Agent | Answer |
|---|---|
| Claude Code 0.118.1 | `protocolVersion: 2`. Capabilities `session {prompt, mcp {stdio, http, acp}, delete, fork, additionalDirectories, systemPrompt, status, options, title}`, `providers`, `auth.status`, `quota`; `_meta.sessionRead`; no auth methods |
| Copilot, agy, Pi, Kiro | `protocolVersion: 1` (v1 only) |

Method changes from v1 (only Claude Code speaks v2; its handlers below are read in code, not called):

| Method | v2 status | Claude Code |
|---|---|---|
| `auth/login` | New; replaces `authenticate` | ? |
| `auth/logout` | New; replaces `logout` | ? |
| `tool_call/cancel` | New: stop one tool call | handler in `dist/v2/agent.js` |
| `terminal/cancel` | New: stop one terminal | handler in `dist/v2/terminal.js` |
| `$/cancel_request` | New protocol method: cancel any pending request | ? |
| `proxy/initialize`, `proxy/successor` | New, unstable schema only | ? |
| `session/load`, `session/set_mode` | Removed (`session/resume`, config options) | n/a |
| client `fs/*`, `terminal/*` | Not in the v2 method list; see the v2 filesystem and terminal RFD | n/a |

The rest of the v1 list (session, providers, quota, `mcp/message`) stays in v2.

## NES

Next Edit Suggestions (`dist/nes/`): an editor reports `document/did{Open,Change,Save,Close,Focus}` and asks `nes/start`, `nes/suggest`, `nes/accept`, `nes/reject`, `nes/close` for the next edit. No agent advertises `nes` in `initialize`, and the method names do not occur in the code of Claude Code, Copilot, agy, or Pi (Kiro not searched). BotDepot has no editor, so NES does not apply.

## Probe an agent

The probe calls each method with harmless params on a fresh session and reads the reply code. It leaves out `logout`, `authenticate`, `providers/set`, and `providers/disable`, which change the login. Run with each agent command from [acp-probing.md](acp-probing.md):

```js
import { mkdtempSync } from "node:fs";
import { acp } from "./lab/acp.ts";

const cwd = mkdtempSync("/tmp/acp-");
const place = { cwd, mcpServers: [] };
await using agent = await acp(command, { cwd, clientCapabilities: { session: { cursors: {}, rewind: {} } } });
await new Promise((resolve) => setTimeout(resolve, 2000));
for (const [method, params] of [
  ["auth/status"], ["providers/list"], ["quota/status"], ["session/list", { cwd }], ["session/status"], ["session/options"],
  ["session/set_mode", { modeId: "__probe__" }],
  ["session/set_config_option", { configId: "__probe__", value: "x" }],
  ["session/set_title", { title: "acp probe" }], ["session/fork", place],
  ["session/rewind", { cursorId: "__probe__" }], ["session/archive"], ["session/unarchive"],
  ["session/close"], ["session/resume", place], ["session/close"],
  ["session/load", place], ["session/delete"],
]) {
  const { result, error } = await agent.request(method, params);
  console.log(`[${method}] ${JSON.stringify(result ?? error)}`);
}
```

Read each reply with:

```sh
jq -s -r '(map(select(.dir=="->" and .msg.id!=null)) | map({key: (.msg.id|tostring), value: .msg.method}) | from_entries) as $m
  | .[] | select(.dir=="<-" and .msg.id!=null and .msg.method==null)
  | "\($m[.msg.id|tostring]) \(.msg.error.code // "ok")"' "$log"
```

## References

Spec, at [agentclientprotocol.com](https://agentclientprotocol.com/overview/introduction):

- v1: [overview](https://agentclientprotocol.com/protocol/v1/overview), [initialization](https://agentclientprotocol.com/protocol/v1/initialization), [schema](https://agentclientprotocol.com/protocol/v1/schema), [draft schema](https://agentclientprotocol.com/protocol/v1/draft/schema) (includes the unstable methods)
- v2: [draft announcement](https://agentclientprotocol.com/announcements/acp-v2-draft), [overview](https://agentclientprotocol.com/protocol/v2/overview), [migrating from v1](https://agentclientprotocol.com/protocol/v2/migration), [initialization](https://agentclientprotocol.com/protocol/v2/initialization), [schema](https://agentclientprotocol.com/protocol/v2/schema), [draft schema](https://agentclientprotocol.com/protocol/v2/draft/schema), [v2 RFD overview](https://agentclientprotocol.com/rfds/v2/overview), [v2 filesystem and terminal RFD](https://agentclientprotocol.com/rfds/v2/client-filesystem-terminal-capabilities)
- [RFD process](https://agentclientprotocol.com/rfds/about). RFDs behind the unstable methods: [session fork](https://agentclientprotocol.com/rfds/session-fork), [session rewind](https://agentclientprotocol.com/rfds/session-rewind), [session cursors](https://agentclientprotocol.com/rfds/session-cursors), [session archive](https://agentclientprotocol.com/rfds/session-archive), [session status](https://agentclientprotocol.com/rfds/session-status), [session options](https://agentclientprotocol.com/rfds/session-options), [LLM providers](https://agentclientprotocol.com/rfds/custom-llm-endpoint), [quotas and limits](https://agentclientprotocol.com/rfds/quotas-and-limits), [MCP over ACP](https://agentclientprotocol.com/rfds/mcp-over-acp), [proxy chains](https://agentclientprotocol.com/rfds/proxy-chains)

v2 in agents, from the web (2026-12-16, not probed):

- Claude Code: [claude-agent-acp PR #1400](https://github.com/agentclientprotocol/claude-agent-acp/pull/1400), "serve experimental ACP v2" (Preview)
- Codex: [codex-acp](https://github.com/agentclientprotocol/codex-acp) lists ACP v2 support
- Gemini CLI and OpenCode: listed as v1 only by third-party client registries ([livespec #159](https://github.com/ttdua/livespec/issues/159), [talos #223](https://github.com/apilots/talos/issues/223))

