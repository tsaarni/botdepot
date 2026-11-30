# botdepot

Local web UI for ACP-compatible CLI coding agents with streaming Markdown/MDX and interactive diagrams (vendored from [yapparatus](https://github.com/tsaarni/yapparatus)).

## Requirements

- Node.js `>= 22.18.0`

## Install

```bash
npm install -g github:tsaarni/botdepot
# or: pnpm add -g github:tsaarni/botdepot
```

## Usage

Start the local server:

```bash
botdepot serve
```

From any repository, attach an ACP coding agent:

```bash
# Antigravity CLI
botdepot attach -- agy acp

# Claude Code
botdepot attach -- npx @agentclientprotocol/claude-agent-acp

# Kiro CLI
botdepot attach -- kiro-cli acp

# Pi
botdepot attach -- npx -y @openma/pi-acp
```

Or launch an agent from the web UI: pick an agent, type the project directory (Tab completes it), and press Launch. The server starts the agent on its own host.

## Configuration

The server reads `~/.config/botdepot/config.yaml` (`$XDG_CONFIG_HOME/botdepot/config.yaml`, or `$BOTDEPOT_CONFIG_DIR/config.yaml`). Every setting is optional. This example sets all of them:

```yaml
# Optional HTTPS/WSS listener for remote agents and the remote web UI, beside the local
# http://127.0.0.1:5173. Without `tls`, the server generates and keeps its own certificate.
listen:
  address: 0.0.0.0:5174
  tls:
    cert: ~/.config/botdepot/tls/my-cert.pem
    key: ~/.config/botdepot/tls/my-key.pem
  # Whether the web UI on this listener can launch agents on the server host.
  # The local web UI always can.
  launch: false

# The token remote `botdepot attach --connect` uses; generated when not set.
auth:
  token: EXAMPLE-TOKEN-123

# Teach connected agents to write diagrams and MDX.
orientation:
  enabled: true

# Agents the web UI can launch, in the order it lists them; the first is selected.
# The four below are built in; an entry here changes only the fields it sets.
# A new agent needs `name` and `command`. `enabled: false` hides an agent.
agents:
  claude:
    name: Claude Code
    command: npx
    args: [-y, "@agentclientprotocol/claude-agent-acp"]

  kiro:
    name: Kiro
    command: kiro-cli
    args: [acp, --agent-engine, v3]

  agy:
    name: Antigravity
    command: agy
    args: [acp]

  pi:
    name: Pi
    command: npx
    args: [-y, "@openma/pi-acp"]
    enabled: false

  mock:
    name: Mock agent
    command: node
    args: [~/src/botdepot/tests/mock-agent/mock-agent.ts]
    env:
      MY_API_KEY: ...
```

A launched agent runs with the server's environment plus its `env`, in the directory typed in the web UI. `~` in `command`, `args`, and `tls` paths is the home directory.

See [DESIGN.md](docs/DESIGN.md) for architecture and [CONTRIBUTING.md](CONTRIBUTING.md) for local development.
