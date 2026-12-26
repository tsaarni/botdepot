# Probing ACP agents

How to run an ACP agent directly and observe its behavior, to answer questions for the `acp-capabilities-<agent>.md` files and [acp-methods.md](acp-methods.md). Record each finding there with the agent version, the date, and the file's marker for live observations.

## The probe client

`pnpm acp-probe [options] -- <agent command…>` (`scripts/acp-probe.ts`) starts the agent, sends `initialize` and `session/new`, runs the steps in order, answers permission requests, and logs every JSON-RPC message, both directions plus stderr, to a JSONL file. It prints a one-line summary per update and the log path.

| Option | Use |
|---|---|
| `--set ID=VALUE` | `session/set_config_option` after `session/new`, e.g. the model (repeatable) |
| `--step prompt:<text>` | send a prompt and wait for its result |
| `--step content:<json>` | prompt with raw `ContentBlock`s, e.g. a `resource` with `blob` |
| `--step call:<method>:<json>` | any request; `sessionId` is added, e.g. `call:session/fork:{"cwd":"…","mcpServers":[]}` |
| `--step cancel:<ms>` / `wait:<ms>` | `session/cancel` during the next prompt / sleep |
| `--permission KIND` | answer with this option kind (`allow_once` default, `reject_once`, `cancel`, …) |
| `--echo-mcp` | attach the stdio MCP server `probe` (`scripts/echo-mcp.ts`) with tool `echo {text}` |
| `--client-caps JSON`, `--new JSON` | `clientCapabilities`; extra `session/new` params |
| `--cwd DIR` | session cwd (default: a new temp dir); a remote path when the agent runs over ssh |

The client advertises no `fs` or `terminal` capability, so agents use their own tools. It answers `elicitation/create` with `cancel` and any other request with `-32601`.

Core of the client, for writing a one-off variant:

```ts
const agent = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"] });
const send = (m: object) => agent.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
createInterface({ input: agent.stdout }).on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "session/request_permission") {
    const opt = msg.params.options.find((o) => o.kind === "allow_once");
    send({ id: msg.id, result: { outcome: { outcome: "selected", optionId: opt.optionId } } });
  } else if (msg.method === "session/update") console.log(msg.params.update);
  else if (msg.id !== undefined && !msg.method) pending.get(msg.id)?.(msg); // a response
});
// request("initialize", { protocolVersion: 1, clientCapabilities: {} })
// request("session/new", { cwd, mcpServers: [] }) -> sessionId
// request("session/prompt", { sessionId, prompt: [{ type: "text", text }] }) -> { stopReason }
```

## Agents

Use the cheapest model and the lowest effort that answers the question. Most questions are about protocol shapes, not answer quality.

| Agent | Command | Cheapest settings | Notes |
|---|---|---|---|
| agy | `agy acp` | `--set model=gemini-4-hydrogen --set thought_level=low` (Hydrogen is the free-tier model and uses the least quota; the default `gemini-4-neon` and `gemini-4-carbon` cost more; usage reports no cost) | Google login in `agy`. Mode `default` asks for shell and MCP |
| Kiro | `kiro-cli acp --agent-engine v3`; on another host: `ssh <host> 'bash -lc "kiro-cli acp --agent-engine v3"'` | `--set model=claude-haiku-4.5 --set effortLevel=low` | Needs `kiro-cli login`. Loads MCP servers from the user's agent profile; the enterprise profile can force `ask` for MCP. Use `--cwd /tmp` (remote path) over ssh |
| Claude Code | `npx -y @agentclientprotocol/claude-agent-acp` | `--set model=haiku --set effort=low` | Uses the `claude` login. Default mode follows user settings (`auto` here asks nothing); `--set mode=default` to see permission requests |
| Copilot | `copilot --acp` | `--set model=mai-code-2-flash --set reasoning_effort=low` (or `claude-haiku-4.5`) | `mode` values are URLs ending in `#agent`, `#plan`, `#autopilot` (`https://agentclientprotocol.com/protocol/session-modes#…`). Autopilot also sets `allow_all: on` |
| Pi | `npx -y @openma/pi-acp` with `PI_ACP_PI_PACKAGE_DIR=~/.pi/agent/install/releases/$(cat ~/.pi/agent/install/current-version)/node_modules/@earendil-works/pi-coding-agent` | the user's flash model (`xiaomi/mimo-v2.6-flash`), `--set thinking=off` (values depend on the model; model options are grouped by provider) | Never sends permission requests. Without the env var it exits at start |

Read each agent's model and option ids from the `session/new` result first (init-only run, no steps): ids and values change between versions.

## Recipes

```sh
# Capabilities and config options only (no model use)
pnpm acp-probe -- agy acp

# One shell command and one MCP call, permission requests logged
pnpm acp-probe --echo-mcp --set model=haiku --set mode=default \
  --step 'prompt:Run `echo hi`, then call the echo tool of the probe MCP server with text "hi". Reply DONE.' \
  -- npx -y @agentclientprotocol/claude-agent-acp

# Fork after one turn
pnpm acp-probe --cwd "$d" --set model=gemini-4-hydrogen --step 'prompt:Reply OK.' --step "call:session/fork:{\"cwd\":\"$d\",\"mcpServers\":[]}" -- agy acp
```

Prompts should name the exact actions and end with "reply DONE" so the turn stays short and predictable.

## Reading the log

Each line is `{t, dir, msg}`: `t` ms since start, `dir` `->` (client to agent), `<-` (agent to client), or `--` (stderr, exit).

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
- Run an init-only probe first to learn the current version, capabilities, and option ids.
- Permission requests appear only when the agent's mode asks: set a default or supervised mode, and use `--echo-mcp` for a predictable MCP tool.
- Compare a probe with BotDepot timelines for breadth: the probe shows the raw wire, timelines show many real sessions.
- Treat agent docs and earlier probes as version-bound; record the version with every finding.
