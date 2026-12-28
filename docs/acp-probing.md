# Probing ACP agents

How to run an ACP agent directly and observe its behavior, to answer questions for the `acp-capabilities-<agent>.md` files and [acp-methods.md](acp-methods.md). Record each finding there with the agent version, the date, and the file's marker for live observations.

## The probe client

`acp(command, options)` in `lab/acp.ts` starts the agent, sends `initialize` and `session/new`, and returns the open session. It answers permission requests, prints a line for each update, and logs every JSON-RPC message, both directions plus stderr. Run a script with `node <<'E'` from the project's root:

```js
import { acp } from "./lab/acp.ts";
await using agent = await acp(["agy", "acp"], { config: { model: "gemini-4-hydrogen" } });
await agent.prompt("Reply OK.");
```

| Option | Use |
|---|---|
| `config` | `session/set_config_option` after `session/new`, such as the model |
| `permission` | answer with this option kind (`allow_once` default, `reject_once`, `cancel`, …) |
| `echoMcp` | attach the stdio MCP server `probe` (`lab/acp/echo-mcp.ts`) with tool `echo {text}` |
| `clientCapabilities`, `newSession` | `clientCapabilities`; extra `session/new` params |
| `cwd` | session cwd (default: a new temp dir); a remote path when the agent runs over ssh |

| Of the agent | Use |
|---|---|
| `prompt(text)` | send a prompt and wait for its result. Also takes raw `ContentBlock`s, such as a `resource` with `blob` |
| `request(method, params)` | any request; `sessionId` is added. Returns `{ result, error }` |
| `notify(method, params)` | any notification, such as `session/cancel` during a prompt |
| `log`, `logFile` | every message so far, as a list and as JSON lines |

The client advertises no `fs` or `terminal` capability, so agents use their own tools. It answers `elicitation/create` with `cancel` and any other request with `-32601`.

## Agents

Use the cheapest model and the lowest effort that answers the question. Most questions are about protocol shapes, not answer quality.

| Agent | Command | Cheapest settings | Notes |
|---|---|---|---|
| agy | `agy acp` | `model=gemini-4-hydrogen`, `thought_level=low` (Hydrogen is the free-tier model and uses the least quota; the default `gemini-4-neon` and `gemini-4-carbon` cost more; usage reports no cost) | Google login in `agy`. Mode `default` asks for shell and MCP |
| Kiro | `kiro-cli acp --agent-engine v3`; on another host: `ssh <host> 'bash -lc "kiro-cli acp --agent-engine v3"'` | `model=claude-haiku-4.5`, `effortLevel=low` | Needs `kiro-cli login`. Loads MCP servers from the user's agent profile; the enterprise profile can force `ask` for MCP. Use `cwd: "/tmp"` (remote path) over ssh |
| Claude Code | `npx -y @agentclientprotocol/claude-agent-acp` | `model=haiku`, `effort=low` | Uses the `claude` login. Default mode follows user settings (`auto` here asks nothing); `mode=default` to see permission requests |
| Copilot | `copilot --acp` | `model=mai-code-2-flash`, `reasoning_effort=low` (or `claude-haiku-4.5`) | `mode` values are URLs ending in `#agent`, `#plan`, `#autopilot` (`https://agentclientprotocol.com/protocol/session-modes#…`). Autopilot also sets `allow_all: on` |
| Pi | `npx -y @openma/pi-acp` with `PI_ACP_PI_PACKAGE_DIR=~/.pi/agent/install/releases/$(cat ~/.pi/agent/install/current-version)/node_modules/@earendil-works/pi-coding-agent` | the user's flash model (`xiaomi/mimo-v2.6-flash`), `thinking=off` (values depend on the model; model options are grouped by provider) | Never sends permission requests. Without the env var it exits at start |

Read each agent's model and option ids from the `session/new` result first (a script without a prompt): ids and values change between versions.

## Recipes

```js
// Capabilities and config options only (no model use)
await using agent = await acp(["agy", "acp"]);
```

```js
// One shell command and one MCP call, permission requests logged
await using agent = await acp(["npx", "-y", "@agentclientprotocol/claude-agent-acp"], {
  echoMcp: true,
  config: { model: "haiku", mode: "default" },
});
await agent.prompt('Run `echo hi`, then call the echo tool of the probe MCP server with text "hi". Reply DONE.');
```

```js
// Cancel a turn after 2 seconds
const turn = agent.prompt("Count slowly to 100.");
setTimeout(() => agent.notify("session/cancel"), 2000);
await turn;
```

```js
// Fork after one turn
await agent.prompt("Reply OK.");
console.log(await agent.request("session/fork", { cwd, mcpServers: [] }));
```

Prompts should name the exact actions and end with "reply DONE" so the turn stays short and predictable.

## Reading the log

In the script, filter `agent.log`. Afterwards, read the file it printed. Each line is `{t, dir, msg}`: `t` ms since start, `dir` `->` (client to agent), `<-` (agent to client), or `--` (stderr, exit).

```sh
jq -c 'select(.msg.method=="session/request_permission") | .msg.params' "$log"
jq -c 'select(.msg.params.update.sessionUpdate|tostring|startswith("tool_call")) | .msg.params.update' "$log"
jq -c 'select(.msg.id==2 and .msg.result) | .msg.result.configOptions[] | {id, currentValue, v: [.options[]?.value]}' "$log"
jq -r 'select(.dir=="--") | .msg' "$log"   # stderr: startup errors, auth, missing packages
```

## Other sources

| Source | Shows | Limits |
|---|---|---|
| BotDepot timelines: `~/.local/state/botdepot/sessions/*/session.jsonl` (also on remote hosts, and `/tmp/bd-dev/state` from `pnpm dev`); format in `format-timeline.md`; agent in the first line's `command` | many real sessions: tool call shapes, config values, usage, titles | normalized and final state only; no permission requests, `_meta`, or `initialize`; large `rawOutput` dropped |
| Kiro: `~/.kiro/logs/<time>-<pid>/kiro.log`; `~/.kiro/sessions/<hash>/sess_<id>/messages.jsonl` | policy decisions (`acp.policy-eval.complete`, `acp.tool_approval.request/response`); injected text | log dirs rotate |
| Claude Code: `~/.claude/projects/<cwd with / as ->/<session>.jsonl`; adapter source `~/.npm/_npx/*/node_modules/@agentclientprotocol/claude-agent-acp/dist/` | SDK transcript; how ACP fields are built | |
| Copilot: `~/.copilot/session-state/<id>/events.jsonl`, `~/.copilot/logs/session-<id>.log` | events and errors per session | |
| agy: `~/.gemini/antigravity-cli/{log,cli.log,conversations,brain}` | logs, SQLite conversations, long tool output | binary is closed source |
| Pi: `~/.pi/agent/sessions/`; adapter source in the npm tarball's source maps | session files | |

## Practice

- One question per run, in a fresh temp cwd; delete anything the prompt creates outside it.
- Run a script without a prompt first to learn the current version, capabilities, and option ids.
- Permission requests appear only when the agent's mode asks: set a default or supervised mode, and use `echoMcp` for a predictable MCP tool.
- Compare a probe with BotDepot timelines for breadth: the probe shows the raw wire, timelines show many real sessions.
- Treat agent docs and earlier probes as version-bound; record the version with every finding.
